import { db } from "../utils/db";
import { userDbSchema } from "../schema/user";
import { branchDbSchema } from "../schema/branch";
import { carDbSchema, carRequestDbSchema } from "../schema/car";
import { userTypes, userStatus, carRequestStatus } from "../utils/constants";
import bcrypt from "bcryptjs";

async function seed() {
  console.log("🌱 Seeding demo data...");

  // 1. Clear existing data (optional, but good for "clean" dry run)
  await db.delete(carRequestDbSchema);
  await db.delete(carDbSchema);
  await db.delete(branchDbSchema);
  await db.delete(userDbSchema);

  const hashedPassword = await bcrypt.hash("password123", 10);

  // 2. Create Users
  const users = await db.insert(userDbSchema).values([
    {
      name: "Demo User",
      email: "user@udrive.com",
      password: hashedPassword,
      role: userTypes.USER,
      status: userStatus.UNVERIFIED,
      phone: "1234567890",
    },
    {
      name: "Branch Admin",
      email: "admin@udrive.com",
      password: hashedPassword,
      role: userTypes.ADMIN,
      status: userStatus.VERIFIED,
      phone: "9876543210",
    },
    {
      name: "Super Admin",
      email: "superadmin@udrive.com",
      password: hashedPassword,
      role: userTypes.SUPER_ADMIN,
      status: userStatus.VERIFIED,
      phone: "5555555555",
    },
  ]).returning();

  const user = users.find(u => u.role === userTypes.USER)!;
  const admin = users.find(u => u.role === userTypes.ADMIN)!;

  // 3. Create Branches
  const branches = await db.insert(branchDbSchema).values([
    { name: "Downtown HQ", address: "123 Main St", phone: "111", admin: admin.id },
    { name: "Airport Terminal", address: "Terminal 1", phone: "222", admin: admin.id },
    { name: "Suburban Hub", address: "Suburbia", phone: "333", admin: admin.id },
  ]).returning();

  // 4. Create Cars
  const cars = await db.insert(carDbSchema).values([
    {
      brand: "Tesla",
      model: "Model 3",
      year: 2023,
      regNo: "TS-01-EL-1234",
      branch: branches[0].id,
      images: ["https://images.unsplash.com/photo-1560958089-b8a1929cea89?w=800"],
      ratePerHour: 500,
      ratePerDay: 8000,
      pricePerKm: 20,
      fuelType: "Electric",
      transmission: "Automatic",
      seats: 5,
      boxId: "BOX-001",
    },
    {
      brand: "Toyota",
      model: "Innova Hycross",
      year: 2024,
      regNo: "TS-02-HY-5678",
      branch: branches[0].id,
      images: ["https://images.unsplash.com/photo-1609521262049-b49e8dca3bcf?w=800"],
      ratePerHour: 300,
      ratePerDay: 5000,
      pricePerKm: 15,
      fuelType: "Hybrid",
      transmission: "Automatic",
      seats: 7,
      boxId: "BOX-002",
    },
    {
      brand: "Mahindra",
      model: "Thar",
      year: 2022,
      regNo: "TS-03-OFF-9999",
      branch: branches[1].id,
      images: ["https://images.unsplash.com/photo-1626081571408-963a7634812a?w=800"],
      ratePerHour: 400,
      ratePerDay: 6000,
      pricePerKm: 18,
      fuelType: "Diesel",
      transmission: "Manual",
      seats: 4,
      boxId: "BOX-003",
    },
  ]).returning();

  // 5. Create Car Requests (History)
  await db.insert(carRequestDbSchema).values([
    {
      car: cars[0].id,
      user: user.id,
      from: new Date(Date.now() - 86400000), // Yesterday
      to: new Date(Date.now() + 86400000), // Tomorrow
      status: carRequestStatus.PENDING,
      paymentStatus: "pending",
    },
    {
      car: cars[1].id,
      user: user.id,
      from: new Date(Date.now() - 172800000), // 2 days ago
      to: new Date(Date.now() - 86400000), // Yesterday
      status: carRequestStatus.COMPLETED,
      paymentStatus: "paid",
    },
  ]);

  console.log("✅ Seeding complete!");
  process.exit(0);
}

seed().catch((err) => {
  console.error("❌ Seeding failed:", err);
  process.exit(1);
});
