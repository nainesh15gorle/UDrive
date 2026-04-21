import { SendEmailCommand } from "@aws-sdk/client-ses";
import { vValidator } from "@hono/valibot-validator";
import { and, desc, eq, inArray, isNull, or } from "drizzle-orm";
import { Hono } from "hono";
import { jwt } from "hono/jwt";
import { branchDbSchema } from "../../schema/branch";
import {
  carDbSchema,
  carRequestDbSchema,
  endCarJourneySchema,
  startCarJourneySchema,
} from "../../schema/car";
import { BILLING_SETTING_DEFAULTS, siteSettingsDbSchema } from "../../schema/settings";
import { userDbSchema } from "../../schema/user";
import { carRequestStatus, userTypes } from "../../utils/constants";
import { db } from "../../utils/db";
import { getCarStatus } from "../../utils/helpers";
import { sesClient } from "../../utils/ses";

export const carJourney = new Hono()
  .use(
    jwt({
      secret: process.env.JWT_SECRET!,
      alg: "HS256"
    })
  )

  /**
   * car.journey.list
   * car.journey.list.by.car/:carId
   * car.journey.list.by.branch/:branchId
   * car.journey.list.by.user/:userId
   * car.journey.start
   * car.journey.end
   * car.journey.update
   * car.journey.delete/:carJourneyId
   */

  // start car journey
  .post(
    "/car.journey.start",
    vValidator("json", startCarJourneySchema),
    async (c) => {
      const user = c.get("jwtPayload") as { id: string; email: string; role: string };
      const body = c.req.valid("json");

      // check if user is user
      if (user.role == userTypes.USER) {
        return c.json({ error: "Forbidden", data: null }, 403);
      }

      // check if the user with id exists or not
      const userResponse = await db
        .select()
        .from(userDbSchema)
        .where(eq(userDbSchema.id, user.id));

      if (userResponse.length === 0) {
        return c.json({ error: "User not found" });
      }

      const carRequestResponse = await db
        .select()
        .from(carRequestDbSchema)
        .where(eq(carRequestDbSchema.id, body.carRequestId))
        .innerJoin(userDbSchema, eq(carRequestDbSchema.user, userDbSchema.id));

      if (carRequestResponse.length === 0) {
        return c.json({ error: "Car request not found" });
      }

      // fetch if car with id exists or not
      const carResponse = await db
        .select()
        .from(carDbSchema)
        .where(eq(carDbSchema.id, carRequestResponse[0].car_request.car));

      if (carResponse.length === 0) {
        return c.json({ error: "Car not found" });
      }

      if (
        carRequestResponse[0].car_request.status !== carRequestStatus.APPROVED
      ) {
        return c.json({ error: "Car request not approved" });
      }

      // start car journey
      const carStatus = await getCarStatus(carResponse[0].boxId);

      // super_admin can start ride even if GPS is unavailable (e.g. local testing or GPS failure)
      let initialDistance: string;
      if (!carStatus.success) {
        if (user.role !== userTypes.SUPER_ADMIN) {
          return c.json({ error: "Failed to get car status, check car API key" });
        }
        // GPS unavailable — super_admin override: record current car totalDistance as baseline
        initialDistance = Number(carResponse[0].totalDistance).toString();
      } else {
        initialDistance = (
          Number(carResponse[0].totalDistance) +
          Number(carStatus.output.Distance)
        ).toString();
      }

      await db
        .update(carRequestDbSchema)
        .set({
          status: carRequestStatus.STARTED,
          startTime: new Date(),
          distanceDriven: initialDistance,
        })
        .where(and(eq(carRequestDbSchema.id, body.carRequestId)));

      try {
        let content = `Dear User,

        Your car journey has been started. Have a safe journey.

        Regards,
        UDrive`;

        const email = new SendEmailCommand({
          Destination: {
            ToAddresses: [carRequestResponse[0].user.email],
          },
          Message: {
            Body: {
              Text: {
                Data: content,
              },
            },
            Subject: {
              Data: "Car Request Update",
            },
          },
          Source: process.env.SES_SENDER_EMAIL,
        });

        await sesClient.send(email);
      } catch (e) {
        console.log(e);
        console.log("Failed to send email");
      }

      return c.json({ data: "Car journey started" });
    }
  )

  // end car journey
  .post(
    "/car.journey.end",
    vValidator("json", endCarJourneySchema),
    async (c) => {
      const user = c.get("jwtPayload") as { id: string; email: string; role: string };
      const body = c.req.valid("json");

      // check if user is user
      if (user.role == userTypes.USER) {
        return c.json({ error: "Forbidden", data: null }, 403);
      }

      // check if the user with id exists or not
      const userResponse = await db
        .select()
        .from(userDbSchema)
        .where(eq(userDbSchema.id, user.id));

      if (userResponse.length === 0) {
        return c.json({ error: "User not found" });
      }

      // check if the car is in a journey
      const carJourneyResponse = await db
        .select()
        .from(carRequestDbSchema)
        .where(
          and(
            eq(carRequestDbSchema.id, body.carRequestId),
            isNull(carRequestDbSchema.endTime)
          )
        )
        .innerJoin(userDbSchema, eq(carRequestDbSchema.user, userDbSchema.id))
        .limit(1);

      if (carJourneyResponse.length === 0) {
        return c.json({ error: "Car not in a journey" });
      }

      const endTime = new Date();
      const booking = carJourneyResponse[0].car_request;

      // ── Fetch all billing settings in one query ──────────────────────────
      const allSettings = await db.select().from(siteSettingsDbSchema);
      const S = Object.fromEntries(allSettings.map((s) => [s.key, s.value]));
      const getSetting = (key: string) =>
        Number(S[key] ?? BILLING_SETTING_DEFAULTS[key] ?? 0);

      // ── Snapshot values stored at booking time ───────────────────────────
      const freeKmPerDay = Number(booking.freeKmPerDay ?? 200);
      const pricePerKm = Number(booking.pricePerKm ?? 10);
      const ratePerDay = Number(booking.ratePerDay ?? 0);
      let numberOfDays = Number(booking.numberOfDays ?? 1);

      // ── 30-day billing cap (Point 12) ────────────────────────────────────
      const longRentalThreshold = getSetting("long_rental_threshold_days"); // 30
      const longRentalCapDays   = getSetting("long_rental_cap_days");       // 20
      const longRentalKmCap     = getSetting("long_rental_km_cap");         // 4000
      let billingCapApplied = "";
      let distanceDriven = body.distanceDriven;

      if (numberOfDays >= longRentalThreshold) {
        numberOfDays = longRentalCapDays; // cap billing days
        billingCapApplied = `30-day cap: billed ${longRentalCapDays} days`;
        if (distanceDriven > longRentalKmCap) {
          billingCapApplied += `, KM capped at ${longRentalKmCap}`;
          distanceDriven = longRentalKmCap; // cap distance for billing
          // (alert email sent below)
        }
      }

      const totalFreeKm = freeKmPerDay * numberOfDays;

      // ── KM tier logic (Point 1) ──────────────────────────────────────────
      // Tier 1: 0 → totalFreeKm        → free
      // Tier 2: +1 → +kmTierExtraLimit → pricePerKm/km
      // Tier 3: beyond tier2            → charge one extra day instead
      const kmTierExtraLimit = getSetting("km_tier_extra_limit"); // 100
      const extraKm = Math.max(0, distanceDriven - totalFreeKm);
      let kmPrice = 0;
      let kmTierExtraDays = 0;

      if (extraKm > 0 && extraKm <= kmTierExtraLimit) {
        // Tier 2: charge per km
        kmPrice = parseFloat((extraKm * pricePerKm).toFixed(2));
      } else if (extraKm > kmTierExtraLimit) {
        // Tier 3: charge one full extra day instead of per km
        kmTierExtraDays = 1;
        kmPrice = 0; // day charge replaces per-km charge
        numberOfDays += 1;
      }

      // ── Late return logic (Point 1a) ─────────────────────────────────────
      const gracePeriodMs    = getSetting("late_grace_period_minutes") * 60 * 1000;
      const lateHourlyRate   = getSetting("late_return_fee_per_hour");
      const lateDayThreshold = getSetting("late_day_threshold_hours"); // 3 hrs
      const bookedEndTime    = new Date(booking.to);
      const lateMs           = Math.max(0, endTime.getTime() - bookedEndTime.getTime());
      let lateReturnFee = 0;

      if (lateMs > gracePeriodMs) {
        const lateHours = (lateMs - gracePeriodMs) / (1000 * 60 * 60);
        if (lateHours >= lateDayThreshold) {
          // Beyond threshold → charge full extra day
          lateReturnFee = ratePerDay;
        } else {
          // Within threshold → charge per hour (ceiling)
          lateReturnFee = Math.ceil(lateHours) * lateHourlyRate;
        }
      }

      // ── Hours driven ─────────────────────────────────────────────────────
      const startTime = booking.startTime ? new Date(booking.startTime) : endTime;
      const hoursDriven = parseFloat(
        ((endTime.getTime() - startTime.getTime()) / (1000 * 60 * 60)).toFixed(2)
      );

      await db
        .update(carRequestDbSchema)
        .set({
          status: carRequestStatus.COMPLETED,
          endTime,
          hoursDriven: hoursDriven.toFixed(2),
          distanceDriven: body.distanceDriven.toFixed(2), // store actual distance
          freeKm: totalFreeKm.toFixed(2),
          extraCharges: body.extraCharges.toFixed(2),
          extraChargesDescription: body.extraChargesDescription,
          discount: body.discount.toFixed(2),
          kmPrice: kmPrice.toFixed(2),
          tollCharges: body.tollCharges.toFixed(2),
          lateReturnFee: lateReturnFee.toFixed(2),
          numberOfDays: numberOfDays.toString(),
          kmTierExtraDays: kmTierExtraDays.toString(),
          billingCapApplied: billingCapApplied || null,
        })
        .where(
          and(
            eq(carRequestDbSchema.id, body.carRequestId),
            isNull(carRequestDbSchema.endTime)
          )
        );

      // ── Send journey end email to user ───────────────────────────────────
      try {
        await sesClient.send(new SendEmailCommand({
          Destination: { ToAddresses: [carJourneyResponse[0].user.email] },
          Message: {
            Body: { Text: { Data: `Dear ${carJourneyResponse[0].user.name ?? "User"},\n\nYour car journey has ended. Please check the UDrive portal for billing details.\n\nRegards,\nUDrive` } },
            Subject: { Data: "Car Journey Completed — Bill Ready" },
          },
          Source: process.env.SES_SENDER_EMAIL,
        }));
      } catch (e) {
        console.log("Failed to send journey end email", e);
      }

      // ── Alert admin if 4000 km cap exceeded (Point 12) ───────────────────
      if (body.distanceDriven > longRentalKmCap && numberOfDays >= longRentalCapDays) {
        try {
          await sesClient.send(new SendEmailCommand({
            Destination: { ToAddresses: [process.env.SES_SENDER_EMAIL!] },
            Message: {
              Body: { Text: { Data: `ALERT: Long rental KM cap exceeded.\n\nUser: ${carJourneyResponse[0].user.name} (${carJourneyResponse[0].user.email})\nActual distance: ${body.distanceDriven} km\nCap: ${longRentalKmCap} km\nBilling capped at ${longRentalKmCap} km.\n\nPlease review this booking.` } },
              Subject: { Data: `ALERT: KM cap exceeded — ${carJourneyResponse[0].user.name}` },
            },
            Source: process.env.SES_SENDER_EMAIL,
          }));
        } catch (e) {
          console.log("Failed to send KM cap alert", e);
        }
      }

      return c.json({ data: "Car journey ended" });
    }
  )

  // upcomming car journey from car request table
  .get("/car.booking.upcomming", async (c) => {
    const user = c.get("jwtPayload") as { id: string; email: string; role: string };

    // check if user is not admin or super admin
    if (user.role !== userTypes.ADMIN && user.role !== userTypes.SUPER_ADMIN) {
      return c.json({ error: "Forbidden", data: null }, 403);
    }

    // check if the user with id exists or not
    const userResponse = await db
      .select()
      .from(userDbSchema)
      .where(eq(userDbSchema.id, user.id));

    if (userResponse.length === 0) {
      return c.json({ error: "User not found" });
    }

    const userBranchs = await db
      .select()
      .from(branchDbSchema)
      .where(eq(branchDbSchema.admin, userResponse[0].id));

    const branchIds = userBranchs.map((branch) => branch.id);

    let response;
    if (user.role === userTypes.ADMIN) {
      // query upcoming bookings from the admin's branch
      response = await db
        .select()
        .from(carRequestDbSchema)
        .where(
          and(
            eq(carRequestDbSchema.status, carRequestStatus.APPROVED),
            inArray(carDbSchema.branch, branchIds)
          )
        )
        .leftJoin(carDbSchema, eq(carRequestDbSchema.car, carDbSchema.id))
        .leftJoin(userDbSchema, eq(carRequestDbSchema.user, userDbSchema.id))
        .orderBy(carRequestDbSchema.from);
    } else {
      // super admin can see all upcoming bookings
      response = await db
        .select()
        .from(carRequestDbSchema)
        .where(eq(carRequestDbSchema.status, carRequestStatus.APPROVED))
        .leftJoin(carDbSchema, eq(carRequestDbSchema.car, carDbSchema.id))
        .leftJoin(userDbSchema, eq(carRequestDbSchema.user, userDbSchema.id))
        .orderBy(carRequestDbSchema.from);
    }

    return c.json({ data: response });
  })

  // ongoing car journey from car journey table
  .get("/car.booking.ongoing", async (c) => {
    const user = c.get("jwtPayload") as { id: string; email: string; role: string };

    // check if user is user
    if (user.role !== userTypes.ADMIN && user.role !== userTypes.SUPER_ADMIN) {
      return c.json({ error: "Forbidden", data: null }, 403);
    }

    // check if the user with id exists or not
    const userResponse = await db
      .select()
      .from(userDbSchema)
      .where(eq(userDbSchema.id, user.id));

    if (userResponse.length === 0) {
      return c.json({ error: "User not found" });
    }

    const userBranchs = await db
      .select()
      .from(branchDbSchema)
      .where(eq(branchDbSchema.admin, userResponse[0].id));

    const branchIds = userBranchs.map((branch) => branch.id);

    let response;
    if (user.role === userTypes.ADMIN) {
      // query all bookings from the admin's branch
      response = await db
        .select()
        .from(carRequestDbSchema)
        .where(
          and(
            eq(carRequestDbSchema.status, carRequestStatus.STARTED),
            inArray(carDbSchema.branch, branchIds)
          )
        )
        .leftJoin(carDbSchema, eq(carRequestDbSchema.car, carDbSchema.id))
        .leftJoin(userDbSchema, eq(carRequestDbSchema.user, userDbSchema.id))
        .orderBy(carRequestDbSchema.to);
    } else {
      // query all ongoing bookings
      response = await db
        .select()
        .from(carRequestDbSchema)
        .where(eq(carRequestDbSchema.status, carRequestStatus.STARTED))
        .leftJoin(carDbSchema, eq(carRequestDbSchema.car, carDbSchema.id))
        .leftJoin(userDbSchema, eq(carRequestDbSchema.user, userDbSchema.id))
        .orderBy(carRequestDbSchema.to);
    }

    return c.json({ data: response });
  })

  .get("/car.booking.completed", async (c) => {
    const user = c.get("jwtPayload") as { id: string; email: string; role: string };

    // check if user is user
    if (user.role !== userTypes.ADMIN && user.role !== userTypes.SUPER_ADMIN) {
      return c.json({ error: "Forbidden", data: null }, 403);
    }

    // check if the user with id exists or not
    const userResponse = await db
      .select()
      .from(userDbSchema)
      .where(eq(userDbSchema.id, user.id));

    if (userResponse.length === 0) {
      return c.json({ error: "User not found" });
    }

    const userBranchs = await db
      .select()
      .from(branchDbSchema)
      .where(eq(branchDbSchema.admin, userResponse[0].id));

    const branchIds = userBranchs.map((branch) => branch.id);

    let response;
    if (user.role === userTypes.ADMIN) {
      // query all bookings from the admin's branch
      response = await db
        .select()
        .from(carRequestDbSchema)
        .where(
          and(
            eq(carRequestDbSchema.status, carRequestStatus.COMPLETED),
            inArray(carDbSchema.branch, branchIds)
          )
        )
        .leftJoin(carDbSchema, eq(carRequestDbSchema.car, carDbSchema.id))
        .leftJoin(userDbSchema, eq(carRequestDbSchema.user, userDbSchema.id))
        .orderBy(desc(carRequestDbSchema.endTime));
    } else {
      // query all ongoing bookings
      response = await db
        .select()
        .from(carRequestDbSchema)
        .where(eq(carRequestDbSchema.status, carRequestStatus.COMPLETED))
        .leftJoin(carDbSchema, eq(carRequestDbSchema.car, carDbSchema.id))
        .leftJoin(userDbSchema, eq(carRequestDbSchema.user, userDbSchema.id))
        .orderBy(desc(carRequestDbSchema.endTime));
    }

    return c.json({ data: response });
  })

  .get("/car.booking.cancelled", async (c) => {
    const user = c.get("jwtPayload") as { id: string; email: string; role: string };

    // check if user is user
    if (user.role !== userTypes.ADMIN && user.role !== userTypes.SUPER_ADMIN) {
      return c.json({ error: "Forbidden", data: null }, 403);
    }

    // check if the user with id exists or not
    const userResponse = await db
      .select()
      .from(userDbSchema)
      .where(eq(userDbSchema.id, user.id));

    if (userResponse.length === 0) {
      return c.json({ error: "User not found" });
    }

    const userBranchs = await db
      .select()
      .from(branchDbSchema)
      .where(eq(branchDbSchema.admin, userResponse[0].id));

    const branchIds = userBranchs.map((branch) => branch.id);

    let response;
    if (user.role === userTypes.ADMIN) {
      // query all bookings from the admin's branch
      response = await db
        .select()
        .from(carRequestDbSchema)
        .where(
          and(
            or(
              eq(carRequestDbSchema.status, carRequestStatus.CANCELLED),
              eq(carRequestDbSchema.status, carRequestStatus.REJECTED)
            ),
            inArray(carDbSchema.branch, branchIds)
          )
        )
        .leftJoin(carDbSchema, eq(carRequestDbSchema.car, carDbSchema.id))
        .leftJoin(userDbSchema, eq(carRequestDbSchema.user, userDbSchema.id))
        .orderBy(desc(carRequestDbSchema.updatedAt));
    } else {
      // query all ongoing bookings
      response = await db
        .select()
        .from(carRequestDbSchema)
        .where(
          or(
            eq(carRequestDbSchema.status, carRequestStatus.CANCELLED),
            eq(carRequestDbSchema.status, carRequestStatus.REJECTED)
          )
        )
        .leftJoin(carDbSchema, eq(carRequestDbSchema.car, carDbSchema.id))
        .leftJoin(userDbSchema, eq(carRequestDbSchema.user, userDbSchema.id))
        .orderBy(desc(carRequestDbSchema.updatedAt));
    }

    return c.json({ data: response });
  });
