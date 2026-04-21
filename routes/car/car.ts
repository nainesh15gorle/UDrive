import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { vValidator } from "@hono/valibot-validator";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { jwt } from "hono/jwt";
import { branchDbSchema } from "../../schema/branch";
import {
  assignCarSchema,
  carDbSchema,
  carSchema,
  imageUploadSchema,
  updateCarSchema,
} from "../../schema/car";
import { userTypes } from "../../utils/constants";
import { db } from "../../utils/db";
import { getCarStatus } from "../../utils/helpers";

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB
const ALLOWED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
]);

/** Strip directory traversal characters from an S3 key segment */
function sanitizeS3Key(key: string): string {
  return key.replace(/[^a-zA-Z0-9._\-]/g, "");
}

// Initialize S3 client
const s3Client = new S3Client({
  region: process.env.AWS_REGION!,
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID!,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY!,
  },
});

export const car = new Hono()
  .use(
    jwt({
      secret: process.env.JWT_SECRET!,
      alg: "HS256"
    })
  )

  .post("/image.upload", vValidator("form", imageUploadSchema), async (c) => {
    const body = c.req.valid("form");

    try {
      const file = body.image;

      // Validate MIME type
      if (!ALLOWED_MIME_TYPES.has(file.type)) {
        return c.json(
          { error: "Invalid file type. Only JPEG, PNG, WebP, and GIF images are allowed.", data: null },
          400
        );
      }

      // Validate file size
      if (file.size > MAX_UPLOAD_BYTES) {
        return c.json(
          { error: "File too large. Maximum allowed size is 5 MB.", data: null },
          400
        );
      }

      const fileBuffer = await file.arrayBuffer();

      // Validate magic bytes (first bytes of file) to prevent MIME spoofing
      const magicBytes = new Uint8Array(fileBuffer.slice(0, 4));
      const isValidImage =
        // JPEG: FF D8 FF
        (magicBytes[0] === 0xff && magicBytes[1] === 0xd8 && magicBytes[2] === 0xff) ||
        // PNG: 89 50 4E 47
        (magicBytes[0] === 0x89 && magicBytes[1] === 0x50 && magicBytes[2] === 0x4e && magicBytes[3] === 0x47) ||
        // GIF: 47 49 46 38
        (magicBytes[0] === 0x47 && magicBytes[1] === 0x49 && magicBytes[2] === 0x46 && magicBytes[3] === 0x38) ||
        // WebP: 52 49 46 46 (RIFF)
        (magicBytes[0] === 0x52 && magicBytes[1] === 0x49 && magicBytes[2] === 0x46 && magicBytes[3] === 0x46);

      if (!isValidImage) {
        return c.json(
          { error: "File content does not match an allowed image format.", data: null },
          400
        );
      }

      const rawName = body.name ?? `${file.name}-${Date.now()}`;
      const fileName = sanitizeS3Key(rawName);

      if (!fileName) {
        return c.json({ error: "Invalid file name.", data: null }, 400);
      }

      const command = new PutObjectCommand({
        Bucket: process.env.AWS_BUCKET_NAME!,
        Key: `cars/${fileName}`,
        Body: Buffer.from(fileBuffer),
        ContentType: file.type,
        ACL: "public-read",
      });

      await s3Client.send(command);

      const imageUrl = `https://${process.env.AWS_BUCKET_NAME}.s3.${process.env.AWS_REGION}.amazonaws.com/cars/${fileName}`;

      return c.json({ data: imageUrl, error: null });
    } catch (error) {
      console.error("Error uploading to S3:", error);
      return c.json({ error: "Failed to upload image", data: null }, 500);
    }
  })

  .get("/image.payment", async (c) => {
    const command = new GetObjectCommand({
      Bucket: process.env.AWS_BUCKET_NAME!,
      Key: "cars/payment-qr.png",
    });

    try {
      await s3Client.send(command);
      return c.json({
        data: `https://${process.env.AWS_BUCKET_NAME}.s3.${process.env.AWS_REGION}.amazonaws.com/cars/payment-qr.png`,
      });
    } catch (error) {
      console.error("Error getting image from S3:", error);
      return c.json({ data: null }, 200);
    }
  })

  .delete("/image.delete/:key", async (c) => {
    // Sanitize to prevent path traversal / arbitrary S3 key deletion
    const rawKey = c.req.param("key");
    const key = sanitizeS3Key(rawKey);

    if (!key) {
      return c.json({ error: "Invalid key", data: null }, 400);
    }

    try {
      const command = new DeleteObjectCommand({
        Bucket: process.env.AWS_BUCKET_NAME!,
        Key: `cars/${key}`,
      });

      await s3Client.send(command);

      return c.json({
        data: {
          message: "Image deleted successfully",
        },
      });
    } catch (error) {
      console.error("Error deleting from S3:", error);
      return c.json({ error: "Failed to delete image" }, 500);
    }
  })

  // ── User document upload (images + PDF) ──────────────────────────────────
  .post("/document.upload", async (c) => {
    try {
      const formData = await c.req.formData();
      const file = formData.get("file") as File | null;

      if (!file) {
        return c.json({ error: "No file provided.", data: null }, 400);
      }

      const ALLOWED_DOC_MIME = new Set([
        "image/jpeg",
        "image/png",
        "image/webp",
        "application/pdf",
      ]);

      if (!ALLOWED_DOC_MIME.has(file.type)) {
        return c.json(
          { error: "Invalid file type. Only JPEG, PNG, WebP, and PDF are allowed.", data: null },
          400
        );
      }

      if (file.size > MAX_UPLOAD_BYTES) {
        return c.json(
          { error: "File too large. Maximum allowed size is 5 MB.", data: null },
          400
        );
      }

      const fileBuffer = await file.arrayBuffer();
      const magicBytes = new Uint8Array(fileBuffer.slice(0, 4));

      const isValidFile =
        // JPEG: FF D8 FF
        (magicBytes[0] === 0xff && magicBytes[1] === 0xd8 && magicBytes[2] === 0xff) ||
        // PNG: 89 50 4E 47
        (magicBytes[0] === 0x89 && magicBytes[1] === 0x50 && magicBytes[2] === 0x4e && magicBytes[3] === 0x47) ||
        // WebP: 52 49 46 46 (RIFF)
        (magicBytes[0] === 0x52 && magicBytes[1] === 0x49 && magicBytes[2] === 0x46 && magicBytes[3] === 0x46) ||
        // PDF: 25 50 44 46 (%PDF)
        (magicBytes[0] === 0x25 && magicBytes[1] === 0x50 && magicBytes[2] === 0x44 && magicBytes[3] === 0x46);

      if (!isValidFile) {
        return c.json(
          { error: "File content does not match the declared type.", data: null },
          400
        );
      }

      const rawName = `${Date.now()}-${file.name}`;
      const fileName = sanitizeS3Key(rawName);

      if (!fileName) {
        return c.json({ error: "Invalid file name.", data: null }, 400);
      }

      const command = new PutObjectCommand({
        Bucket: process.env.AWS_BUCKET_NAME!,
        Key: `users/${fileName}`,
        Body: Buffer.from(fileBuffer),
        ContentType: file.type,
        ACL: "public-read",
      });

      await s3Client.send(command);

      const fileUrl = `https://${process.env.AWS_BUCKET_NAME}.s3.${process.env.AWS_REGION}.amazonaws.com/users/${fileName}`;
      return c.json({ data: fileUrl, error: null });
    } catch (error) {
      console.error("Error uploading document to S3:", error);
      return c.json({ error: "Failed to upload file", data: null }, 500);
    }
  })

  .delete("/document.delete/:key", async (c) => {
    const rawKey = c.req.param("key");
    const key = sanitizeS3Key(rawKey);

    if (!key) {
      return c.json({ error: "Invalid key", data: null }, 400);
    }

    try {
      const command = new DeleteObjectCommand({
        Bucket: process.env.AWS_BUCKET_NAME!,
        Key: `users/${key}`,
      });

      await s3Client.send(command);
      return c.json({ data: "File deleted successfully", error: null });
    } catch (error) {
      console.error("Error deleting from S3:", error);
      return c.json({ error: "Failed to delete file", data: null }, 500);
    }
  })

  // create car (super admin only)
  .post("/car.create", vValidator("json", carSchema), async (c) => {
    const user = c.get("jwtPayload") as { id: string; email: string; role: string };
    const body = c.req.valid("json");

    // check if user is super admin
    if (user.role !== userTypes.SUPER_ADMIN) {
      return c.json({ error: "Forbidden", data: null }, 403);
    }

    //fetch if branch with id exists or not
    const branchResponse = await db
      .select()
      .from(branchDbSchema)
      .where(eq(branchDbSchema.id, body.branch));

    if (branchResponse.length === 0) {
      return c.json({ error: "Branch not found" });
    }

    const response = await db.insert(carDbSchema).values(body).returning();

    if (response.length === 0) {
      return c.json({ error: "Car not created" });
    }

    return c.json({ data: response[0] });
  })

  .get("/car.status/all", async (c) => {
    const user = c.get("jwtPayload") as { id: string; email: string; role: string };
    if (user.role !== userTypes.SUPER_ADMIN) {
      return c.json({ error: "Forbidden", data: null }, 403);
    }

    const cars = await db
      .select({
        id: carDbSchema.id,
        brand: carDbSchema.brand,
        model: carDbSchema.model,
        regNo: carDbSchema.regNo,
        boxId: carDbSchema.boxId,
        branch: carDbSchema.branch,
      })
      .from(carDbSchema);

    if (cars.length === 0) return c.json({ data: [] });

    let raw: { BoxId: string }[] = [];
    try {
      const res = await fetch(process.env.TRACKER_API_URL!);
      raw = (await res.json()) as { BoxId: string }[];
    } catch {
      return c.json({ data: [] });
    }

    const result = cars
      .map((car) => {
        const entry = raw.find((r) => r.BoxId === car.boxId);
        if (!entry) return null;
        return { car, car_status: entry };
      })
      .filter(Boolean);

    return c.json({ data: result });
  })

  .get("/car.status/:id", async (c) => {
    const carId = c.req.param("id");

    const cars = await db
      .select({
        boxId: carDbSchema.boxId,
      })
      .from(carDbSchema)
      .where(eq(carDbSchema.id, carId))
      .limit(1);

    const car = cars.at(0);

    if (!car) {
      return c.json({ error: "Car not found" });
    }

    const carStatus = await getCarStatus(car.boxId);

    if (!carStatus.success) {
      console.log(JSON.stringify(carStatus.issues, null, 2));
      return c.json({ error: "Failed to get car status" });
    }

    return c.json({ data: carStatus.output });
  })

  // update car (super admin only)
  .put("/car.update", vValidator("json", updateCarSchema), async (c) => {
    const user = c.get("jwtPayload") as { id: string; email: string; role: string };
    const body = c.req.valid("json");

    // check if user is super admin
    if (user.role !== userTypes.SUPER_ADMIN) {
      return c.json({ error: "Forbidden", data: null }, 403);
    }

    //fetch if branch with id exists or not
    const branchResponse = await db
      .select()
      .from(branchDbSchema)
      .where(eq(branchDbSchema.id, body.branch));

    if (branchResponse.length === 0) {
      return c.json({ error: "Branch not found" });
    }

    const response = await db
      .update(carDbSchema)
      .set(body)
      .where(eq(carDbSchema.id, body.id))
      .returning();

    if (response.length === 0) {
      return c.json({ error: "Car not updated" });
    }

    return c.json({ data: response[0] });
  })

  // assign car to branch (super admin only)
  .post("/car.assign", vValidator("json", assignCarSchema), async (c) => {
    const user = c.get("jwtPayload") as { id: string; email: string; role: string };
    const body = c.req.valid("json");

    // check if user is super admin
    if (user.role !== userTypes.SUPER_ADMIN) {
      return c.json({ error: "Forbidden", data: null }, 403);
    }

    //fetch if car with id exists or not
    const carResponse = await db
      .select()
      .from(carDbSchema)
      .where(eq(carDbSchema.id, body.carId));

    if (carResponse.length === 0) {
      return c.json({ error: "Car not found" });
    }

    //fetch if branch with id exists or not
    const branchResponse = await db
      .select()
      .from(branchDbSchema)
      .where(eq(branchDbSchema.id, body.branchId));

    if (branchResponse.length === 0) {
      return c.json({ error: "Branch not found" });
    }

    const response = await db
      .update(carDbSchema)
      .set({ branch: body.branchId })
      .where(eq(carDbSchema.id, body.carId))
      .returning();

    if (response.length === 0) {
      return c.json({ error: "Car not assigned" });
    }

    return c.json({ data: response[0] });
  })

  // get car by id
  .get("/car.getById/:id", async (c) => {
    const id = c.req.param("id");
    const car = await db
      .select()
      .from(carDbSchema)
      .where(eq(carDbSchema.id, id))
      .leftJoin(branchDbSchema, eq(carDbSchema.branch, branchDbSchema.id))
      .limit(1);
    return c.json({ data: car[0] });
  })

  // get all cars
  .get("/car.getAll", async (c) => {
    const cars = await db
      .select({
        id: carDbSchema.id,
        brand: carDbSchema.brand,
        model: carDbSchema.model,
        year: carDbSchema.year,
        regNo: carDbSchema.regNo,
        ratePerHour: carDbSchema.ratePerHour,
        ratePerDay: carDbSchema.ratePerDay,
        pricePerKm: carDbSchema.pricePerKm,
        fuelType: carDbSchema.fuelType,
        transmission: carDbSchema.transmission,
        seats: carDbSchema.seats,
        images: carDbSchema.images,
        branch: carDbSchema.branch,
        boxId: carDbSchema.boxId,
        branchName: branchDbSchema.name,
      })
      .from(carDbSchema)
      .leftJoin(branchDbSchema, eq(carDbSchema.branch, branchDbSchema.id));
    return c.json({ data: cars });
  })

  // get all cars by branch id
  .get("/car.getByBranchId/:id", async (c) => {
    const id = c.req.param("id");
    const cars = await db
      .select({
        id: carDbSchema.id,
        brand: carDbSchema.brand,
        model: carDbSchema.model,
        year: carDbSchema.year,
        regNo: carDbSchema.regNo,
        ratePerHour: carDbSchema.ratePerHour,
        ratePerDay: carDbSchema.ratePerDay,
        pricePerKm: carDbSchema.pricePerKm,
        fuelType: carDbSchema.fuelType,
        transmission: carDbSchema.transmission,
        seats: carDbSchema.seats,
        images: carDbSchema.images,
        branch: carDbSchema.branch,
        boxId: carDbSchema.boxId,
        branchName: branchDbSchema.name,
      })
      .from(carDbSchema)
      .where(eq(carDbSchema.branch, id))
      .leftJoin(branchDbSchema, eq(carDbSchema.branch, branchDbSchema.id));

    return c.json({ data: cars });
  })

  // delete car (super admin only)
  .delete("/car.delete/:id", async (c) => {
    const user = c.get("jwtPayload") as { id: string; email: string; role: string };
    const id = c.req.param("id");

    // check if user is super admin
    if (user.role !== userTypes.SUPER_ADMIN) {
      return c.json({ error: "Forbidden", data: null }, 403);
    }

    const response = await db
      .delete(carDbSchema)
      .where(eq(carDbSchema.id, id))
      .returning();

    if (response.length === 0) {
      return c.json({ error: "Car not deleted" });
    }

    return c.json({ data: `deleted car with id ${id}` });
  });
