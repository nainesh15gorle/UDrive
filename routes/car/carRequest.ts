import { SendEmailCommand } from "@aws-sdk/client-ses";
import { vValidator } from "@hono/valibot-validator";
import { and, desc, eq, gte, lte, notInArray, or } from "drizzle-orm";
import { Hono } from "hono";
import { jwt } from "hono/jwt";
import { branchDbSchema } from "../../schema/branch";
import {
  cancelCarJourneySchema,
  carDbSchema,
  carRequestDbSchema,
  carRequestSchema,
  getTransferableCarsSchema,
  updateCarRequestSchema,
  type CarSchemaType,
} from "../../schema/car";
import { BILLING_SETTING_DEFAULTS, siteSettingsDbSchema } from "../../schema/settings";
import { userDbSchema } from "../../schema/user";
import { carRequestStatus, userTypes } from "../../utils/constants";
import { db } from "../../utils/db";
import { getCarStatus, toTitleCase } from "../../utils/helpers";
import { sesClient } from "../../utils/ses";

export const carRequest = new Hono()
  .use(
    jwt({
      secret: process.env.JWT_SECRET!,
      alg: "HS256"
    })
  )

  .get(
    "/cars.transferable.get",
    vValidator("query", getTransferableCarsSchema),
    async (c) => {
      const user = c.get("jwtPayload") as { id: string; email: string; role: string };
      const { from, to } = c.req.valid("query");

      if (user.role !== userTypes.SUPER_ADMIN) {
        return c.json({ error: "Forbidden", data: null }, 403);
      }

      const cars = await db
        .select()
        .from(carDbSchema)
        .where(
          notInArray(
            carDbSchema.id,
            db
              .select({ id: carRequestDbSchema.car })
              .from(carRequestDbSchema)
              .where(
                and(
                  or(
                    eq(carRequestDbSchema.status, carRequestStatus.APPROVED),
                    eq(carRequestDbSchema.status, carRequestStatus.STARTED)
                  ),
                  or(
                    and(
                      gte(carRequestDbSchema.from, new Date(from)),
                      lte(carRequestDbSchema.from, new Date(to))
                    ),
                    and(
                      gte(carRequestDbSchema.to, new Date(from)),
                      lte(carRequestDbSchema.to, new Date(to))
                    )
                  )
                )
              )
          )
        );

      return c.json({ data: cars });
    }
  )

  /**
   * user
   * car.request
   *
   * car.request.list.by.branch/:branchId/:status
   * car.request.list/:carId/:status
   *
   * admin
   * car.request.update (approve/reject)
   * car.request.delete/:carRequestId
   */

  // create car request
  .post("/car.request", vValidator("json", carRequestSchema), async (c) => {
    const user = c.get("jwtPayload") as { id: string; email: string; role: string };
    const body = c.req.valid("json");

    // check if user is user
    if (user.role !== userTypes.USER) {
      return c.json({ error: "Forbidden", data: null }, 403);
    }

    // check if the user with id exists or not
    const userResponse = await db
      .select()
      .from(userDbSchema)
      .where(eq(userDbSchema.email, user.email));

    if (userResponse.length === 0) {
      return c.json({ error: "User not found" });
    }

    // check if user has completed their profile
    const u = userResponse[0];
    const profileIncomplete =
      !u.name || !u.phone || !u.address || !u.city || !u.state ||
      !u.panCard || !u.drivingLicense || !u.aadhaarNumber;

    if (profileIncomplete) {
      return c.json(
        { error: "Please complete your profile before booking a car" },
        403
      );
    }

    // check if user has accepted terms and conditions
    if (!u.termsAcceptedAt) {
      return c.json(
        { error: "Please accept the terms and conditions before booking a car" },
        403
      );
    }

    // fetch if car with id exists or not
    const carResponse = await db
      .select()
      .from(carDbSchema)
      .where(eq(carDbSchema.id, body.car));

    if (carResponse.length === 0) {
      return c.json({ error: "Car not found" });
    }

    //fetch if branch with id exists or not
    const branchResponse = await db
      .select()
      .from(branchDbSchema)
      .where(eq(branchDbSchema.id, carResponse[0].branch));

    if (branchResponse.length === 0) {
      return c.json({ error: "Branch not found" });
    }

    console.log(body);

    // check if the car is already booked by the user
    const userCarRequests = await db
      .select()
      .from(carRequestDbSchema)
      .where(
        and(
          eq(carRequestDbSchema.car, body.car),
          eq(carRequestDbSchema.user, userResponse[0].id),
          and(
            or(
              eq(carRequestDbSchema.status, carRequestStatus.PENDING),
              eq(carRequestDbSchema.status, carRequestStatus.APPROVED),
              eq(carRequestDbSchema.status, carRequestStatus.STARTED)
            ),
            or(
              and(
                gte(carRequestDbSchema.from, new Date(body.from)),
                lte(carRequestDbSchema.from, new Date(body.to))
              ),
              and(
                gte(carRequestDbSchema.to, new Date(body.from)),
                lte(carRequestDbSchema.to, new Date(body.to))
              ),
              and(
                lte(carRequestDbSchema.from, new Date(body.from)),
                gte(carRequestDbSchema.to, new Date(body.to))
              )
            )
          )
        )
      );

    if (userCarRequests.length > 0) {
      return c.json({
        error: "Car is already booked by the you in the specified time frame",
      });
    }

    // Check for overlapping approved or started bookings
    const overlappingRequests = await db
      .select()
      .from(carRequestDbSchema)
      .where(
        and(
          eq(carRequestDbSchema.car, body.car),
          and(
            or(
              eq(carRequestDbSchema.status, carRequestStatus.APPROVED),
              eq(carRequestDbSchema.status, carRequestStatus.STARTED)
            ),
            or(
              and(
                gte(carRequestDbSchema.from, new Date(body.from)),
                lte(carRequestDbSchema.from, new Date(body.to))
              ),
              and(
                gte(carRequestDbSchema.to, new Date(body.from)),
                lte(carRequestDbSchema.to, new Date(body.to))
              ),
              and(
                lte(carRequestDbSchema.from, new Date(body.from)),
                gte(carRequestDbSchema.to, new Date(body.to))
              )
            )
          )
        )
      );

    if (overlappingRequests.length > 0) {
      return c.json({
        error: "Car is already booked in the specified time frame",
      });
    }

    // Fetch billing settings to snapshot at booking time
    const billingSettings = await db
      .select()
      .from(siteSettingsDbSchema)
      .where(
        or(
          eq(siteSettingsDbSchema.key, "free_km_per_day"),
          eq(siteSettingsDbSchema.key, "advance_payment_enabled"),
          eq(siteSettingsDbSchema.key, "advance_payment_amount")
        )
      );

    const settingsMap = Object.fromEntries(
      billingSettings.map((s) => [s.key, s.value])
    );
    const freeKmPerDay = Number(
      settingsMap.free_km_per_day ?? BILLING_SETTING_DEFAULTS.free_km_per_day
    );
    const advanceEnabled = (settingsMap.advance_payment_enabled ?? "no") === "yes";
    const advanceAmount = advanceEnabled
      ? Number(settingsMap.advance_payment_amount ?? BILLING_SETTING_DEFAULTS.advance_payment_amount)
      : 0;

    // Calculate number of days (ceil to nearest day)
    const fromDate = new Date(body.from);
    const toDate = new Date(body.to);
    const durationMs = toDate.getTime() - fromDate.getTime();
    const numberOfDays = Math.max(1, Math.ceil(durationMs / (1000 * 60 * 60 * 24)));

    // Snapshot per-car rates at booking time
    const ratePerDay = carResponse[0].ratePerDay || carResponse[0].ratePerHour * 24;
    const pricePerKm = carResponse[0].pricePerKm || 10;

    // create car request
    const carRequestBody = {
      car: body.car,
      user: userResponse[0].id,
      branch: branchResponse[0].id,
      from: fromDate,
      to: toDate,
      status: carRequestStatus.PENDING,
      bookingTermsAcceptedAt: new Date(),
      numberOfDays: numberOfDays.toString(),
      ratePerDay: ratePerDay.toString(),
      freeKmPerDay: freeKmPerDay.toString(),
      pricePerKm: pricePerKm.toString(),
      advanceAmount: advanceAmount > 0 ? advanceAmount.toString() : null,
    };

    const response = await db
      .insert(carRequestDbSchema)
      .values(carRequestBody)
      .returning();

    if (response.length === 0) {
      return c.json({ error: "Car request not created" });
    }

    return c.json({ data: response[0] });
  })

  // list all car requests
  .get("/car.request.list", async (c) => {
    const user = c.get("jwtPayload") as { id: string; email: string; role: string };

    // check if user is admin
    if (user.role !== userTypes.SUPER_ADMIN && user.role !== userTypes.ADMIN) {
      return c.json({ error: "Forbidden", data: null }, 403);
    }

    // fetch all car requests with either pending, or rejected status
    const response = await db
      .select()
      .from(carRequestDbSchema)
      .where(eq(carRequestDbSchema.status, carRequestStatus.PENDING))
      .leftJoin(userDbSchema, eq(carRequestDbSchema.user, userDbSchema.id))
      .leftJoin(carDbSchema, eq(carRequestDbSchema.car, carDbSchema.id));

    return c.json({ data: response });
  })

  // list all car requests by user id
  .get("/car.request.listByUser", async (c) => {
    const user = c.get("jwtPayload") as { id: string; email: string; role: string };

    // check if user is user
    if (user.role !== userTypes.USER) {
      return c.json({ error: "Forbidden", data: null }, 403);
    }

    // check if the user with id exists or not
    const userResponse = await db
      .select()
      .from(userDbSchema)
      .where(eq(userDbSchema.email, user.email));

    if (userResponse.length === 0) {
      return c.json({ error: "User not found" });
    }

    // fetch car requests by user
    const response = await db
      .select()
      .from(carRequestDbSchema)
      .where(eq(carRequestDbSchema.user, userResponse[0].id))
      .leftJoin(carDbSchema, eq(carRequestDbSchema.car, carDbSchema.id))
      .leftJoin(branchDbSchema, eq(carDbSchema.branch, branchDbSchema.id))
      .orderBy(desc(carRequestDbSchema.updatedAt));

    return c.json({ data: response });
  })

  // list car requests by car
  .get("/car.request.list/:carId/:status", async (c) => {
    const user = c.get("jwtPayload") as { id: string; email: string; role: string };
    const carId = c.req.param("carId");
    const status = c.req.param("status");

    // check if user is admin
    if (user.role !== userTypes.ADMIN) {
      return c.json({ error: "Forbidden", data: null }, 403);
    }

    //fetch if car with id exists or not
    const carResponse = await db
      .select()
      .from(carDbSchema)
      .where(eq(carDbSchema.id, carId));

    if (carResponse.length === 0) {
      return c.json({ error: "Car not found" });
    }

    // fetch car requests by car
    const response = await db
      .select()
      .from(carRequestDbSchema)
      .where(
        and(
          eq(carRequestDbSchema.car, carId),
          eq(carRequestDbSchema.status, status)
        )
      );

    return c.json({ data: response });
  })

  // update car request
  .post(
    "/car.request.update",
    vValidator("json", updateCarRequestSchema),
    async (c) => {
      const user = c.get("jwtPayload") as { id: string; email: string; role: string };
      const body = c.req.valid("json");

      // check if user is admin
      if (
        user.role !== userTypes.ADMIN &&
        user.role !== userTypes.SUPER_ADMIN
      ) {
        return c.json({ error: "Forbidden", data: null }, 403);
      }

      //fetch if car request with id exists or not
      const carRequestResponseList = await db
        .select()
        .from(carRequestDbSchema)
        .where(eq(carRequestDbSchema.id, body.id))
        .innerJoin(userDbSchema, eq(carRequestDbSchema.user, userDbSchema.id))
        .innerJoin(carDbSchema, eq(carRequestDbSchema.car, carDbSchema.id))
        .limit(1);

      const carRequestResponse = carRequestResponseList.at(0);

      if (!carRequestResponse) {
        return c.json({ error: "Car request not found" });
      }

      const {
        car_request: carRequest,
        user: carUser,
        car: currentCar,
      } = carRequestResponse;

      let response: CarSchemaType[];

      // update car request
      if (body.status === carRequestStatus.TRANSFERRED) {
        if (user.role !== userTypes.SUPER_ADMIN) {
          return c.json({ error: "Forbidden", data: null }, 403);
        }

        if (!body.newCarId) {
          return c.json({ error: "New car id is required" });
        }

        const currentCarStatus = await getCarStatus(currentCar.boxId);

        if (!currentCarStatus.success) {
          return c.json({
            error:
              "Failed to get car status, make sure the car is connected to the internet",
          });
        }

        const newCarResponse = await db
          .select()
          .from(carDbSchema)
          .where(eq(carDbSchema.id, body.newCarId));

        const newCar = newCarResponse.at(0);

        if (!newCar) {
          return c.json({ error: "New car not found" });
        }

        const newCarStatus = await getCarStatus(newCar.boxId);

        if (!newCarStatus.success) {
          return c.json({
            error:
              "Failed to get new car status, make sure the new car is connected to the internet",
          });
        }

        const alreadyDrivenDistanceDelta =
          Number(currentCarStatus.output.Distance) -
          Number(carRequest.distanceDriven);

        if (
          isNaN(alreadyDrivenDistanceDelta) ||
          alreadyDrivenDistanceDelta < 0
        ) {
          return c.json({
            error: "Invalid distance driven",
          });
        }

        const newCarInitialDistance = (
          Number(newCarStatus.output.Distance) - alreadyDrivenDistanceDelta
        ).toString();

        // check if the car with id exists or not
        response = await db.transaction(async (tx) => {
          await tx.insert(carRequestDbSchema).values({
            status: carRequestStatus.STARTED,
            startTime: carRequest.startTime,
            from: carRequest.from,
            to: carRequest.to,
            user: carRequest.user,
            car: body.newCarId!,
            distanceDriven: newCarInitialDistance,
          });

          return tx
            .update(carRequestDbSchema)
            .set({ status: body.status, updatedAt: new Date() })
            .where(eq(carRequestDbSchema.id, body.id))
            .returning();
        });
      } else {
        response = await db
          .update(carRequestDbSchema)
          .set({ status: body.status, updatedAt: new Date() })
          .where(eq(carRequestDbSchema.id, body.id))
          .returning();
      }

      if (response.length === 0) {
        return c.json({ error: "Car request not updated" });
      }

      try {
        let content = `Dear User,

Your car request has been ${body.status.toLowerCase()}. Please check the UDrive portal for more details.

Regards,
UDrive`;

        const email = new SendEmailCommand({
          Destination: {
            ToAddresses: [carUser.email],
          },
          Message: {
            Body: {
              Text: {
                Data: content,
              },
            },
            Subject: {
              Data: `Car Request ${toTitleCase(body.status)}`,
            },
          },
          Source: process.env.SES_SENDER_EMAIL,
        });

        await sesClient.send(email);
      } catch (e) {
        console.error(e);
      }

      return c.json({ data: response[0] });
    }
  )

  // delete car request
  .post("/car.request.delete/:carRequestId", async (c) => {
    const user = c.get("jwtPayload") as { id: string; email: string; role: string };
    const carRequestId = c.req.param("carRequestId");

    // check if user is admin
    if (user.role !== userTypes.ADMIN) {
      return c.json({ error: "Forbidden", data: null }, 403);
    }

    //fetch if car request with id exists or not
    const carRequestResponse = await db
      .select()
      .from(carRequestDbSchema)
      .where(eq(carRequestDbSchema.id, carRequestId));

    if (carRequestResponse.length === 0) {
      return c.json({ error: "Car request not found" });
    }

    // delete car request
    const response = await db
      .delete(carRequestDbSchema)
      .where(eq(carRequestDbSchema.id, carRequestId))
      .returning();

    if (response.length === 0) {
      return c.json({ error: "Car request not deleted" });
    }

    return c.json({ data: response[0] });
  })

  // mark advance payment received or refunded (admin only)
  .post("/car.request.advance.mark", async (c) => {
    const user = c.get("jwtPayload") as { id: string; email: string; role: string };
    if (user.role !== userTypes.ADMIN && user.role !== userTypes.SUPER_ADMIN) {
      return c.json({ error: "Forbidden", data: null }, 403);
    }

    const body = await c.req.json<{ id: string; paid: boolean }>();
    if (!body.id) return c.json({ error: "id is required" }, 400);

    await db
      .update(carRequestDbSchema)
      .set({ advancePaid: body.paid ? "yes" : "no" })
      .where(eq(carRequestDbSchema.id, body.id));

    return c.json({ data: body.paid ? "Advance marked as received" : "Advance marked as not received" });
  })

  // mark final payment received or pending (admin only)
  .post("/car.request.markPaid", async (c) => {
    const user = c.get("jwtPayload") as { id: string; email: string; role: string };
    if (user.role !== userTypes.ADMIN && user.role !== userTypes.SUPER_ADMIN) {
      return c.json({ error: "Forbidden", data: null }, 403);
    }

    const body = await c.req.json<{ id: string; paid: boolean }>();
    if (!body.id) return c.json({ error: "id is required" }, 400);

    await db
      .update(carRequestDbSchema)
      .set({ paymentStatus: body.paid ? "paid" : "pending" })
      .where(eq(carRequestDbSchema.id, body.id));

    return c.json({ data: body.paid ? "Payment marked as received" : "Payment marked as pending" });
  })

  // cancel car request (user-initiated) with time-based cancellation fee
  .post(
    "/car.request.cancel",
    vValidator("json", cancelCarJourneySchema),
    async (c) => {
      const user = c.get("jwtPayload") as { id: string; email: string; role: string };
      const body = c.req.valid("json");

      if (user.role !== userTypes.USER) {
        return c.json({ error: "Forbidden", data: null }, 403);
      }

      // fetch user
      const userResponse = await db
        .select()
        .from(userDbSchema)
        .where(eq(userDbSchema.email, user.email))
        .limit(1);

      if (userResponse.length === 0) {
        return c.json({ error: "User not found" }, 404);
      }

      // fetch car request
      const carRequestList = await db
        .select()
        .from(carRequestDbSchema)
        .leftJoin(carDbSchema, eq(carRequestDbSchema.car, carDbSchema.id))
        .where(
          and(
            eq(carRequestDbSchema.id, body.id),
            eq(carRequestDbSchema.user, userResponse[0].id)
          )
        )
        .limit(1);

      const carRequestRow = carRequestList.at(0);

      if (!carRequestRow) {
        return c.json({ error: "Car request not found" }, 404);
      }

      const { car_request: carRequest, car } = carRequestRow;

      if (
        carRequest.status !== carRequestStatus.PENDING &&
        carRequest.status !== carRequestStatus.APPROVED
      ) {
        return c.json(
          { error: "Only pending or approved bookings can be cancelled" },
          400
        );
      }

      // Fetch cancellation settings
      const cancellationSettings = await db
        .select()
        .from(siteSettingsDbSchema)
        .where(
          or(
            eq(siteSettingsDbSchema.key, "cancellation_48h_percent"),
            eq(siteSettingsDbSchema.key, "cancellation_24h_percent"),
            eq(siteSettingsDbSchema.key, "cancellation_lt24h_percent")
          )
        );

      const settingsMap = Object.fromEntries(
        cancellationSettings.map((s) => [s.key, s.value])
      );
      const pct48h = Number(
        settingsMap.cancellation_48h_percent ??
          BILLING_SETTING_DEFAULTS.cancellation_48h_percent
      );
      const pct24h = Number(
        settingsMap.cancellation_24h_percent ??
          BILLING_SETTING_DEFAULTS.cancellation_24h_percent
      );
      const pctLt24h = Number(
        settingsMap.cancellation_lt24h_percent ??
          BILLING_SETTING_DEFAULTS.cancellation_lt24h_percent
      );

      // Calculate hours until pickup
      const now = new Date();
      const pickupTime = new Date(carRequest.from);
      const hoursUntilPickup =
        (pickupTime.getTime() - now.getTime()) / (1000 * 60 * 60);

      // Calculate base charge using snapshot values
      const numberOfDays = Number(carRequest.numberOfDays ?? 1);
      const ratePerDay =
        Number(carRequest.ratePerDay) ||
        (car ? car.ratePerHour * 24 : 0);
      const baseCharge = numberOfDays * ratePerDay;

      // Apply time-based cancellation fee
      let cancellationPercent: number;
      if (hoursUntilPickup >= 48) {
        cancellationPercent = pct48h; // 0% — free
      } else if (hoursUntilPickup >= 24) {
        cancellationPercent = pct24h; // 25%
      } else {
        cancellationPercent = pctLt24h; // 50%
      }

      const cancellationFee = Math.round(
        (baseCharge * cancellationPercent) / 100
      );

      const response = await db
        .update(carRequestDbSchema)
        .set({
          status: carRequestStatus.CANCELLED,
          cancellationFee: cancellationFee.toString(),
          updatedAt: new Date(),
        })
        .where(eq(carRequestDbSchema.id, body.id))
        .returning();

      if (response.length === 0) {
        return c.json({ error: "Failed to cancel booking" }, 500);
      }

      return c.json({
        data: response[0],
        cancellationFee,
        message:
          cancellationFee > 0
            ? `Booking cancelled. A cancellation fee of ₹${cancellationFee} applies.`
            : "Booking cancelled with no charge.",
      });
    }
  );
