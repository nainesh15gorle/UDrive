
const BASE_URL = "http://localhost:3000/api";

async function test() {
  console.log("🚀 Starting API Dry Run...");

  const login = async (email: string) => {
    const res = await fetch(`${BASE_URL}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: "password123" }),
    });
    const data = await res.json() as any;
    if (!data.data) throw new Error(`Login failed for ${email}: ${JSON.stringify(data)}`);
    return data.data;
  };

  try {
    const userToken = await login("user@udrive.com");
    const adminToken = await login("admin@udrive.com");
    const superAdminToken = await login("superadmin@udrive.com");

    const tests = [
      { name: "Healthcheck", url: "http://localhost:3000/healthcheck", method: "GET", token: "" },
      { name: "Me (User)", url: `${BASE_URL}/auth/user`, method: "GET", token: userToken },
      { name: "Cars (User)", url: `${BASE_URL}/car.getAll`, method: "GET", token: userToken },
      { name: "Branches (User)", url: `${BASE_URL}/branch.getAll`, method: "GET", token: userToken },
      { name: "My Bookings (User)", url: `${BASE_URL}/car.request.listByUser`, method: "GET", token: userToken },
      { name: "Pending Requests (Admin)", url: `${BASE_URL}/car.request.list`, method: "GET", token: adminToken },
      { name: "Upcoming Bookings (Admin)", url: `${BASE_URL}/car.booking.upcomming`, method: "GET", token: adminToken },
      { name: "Ongoing Bookings (Admin)", url: `${BASE_URL}/car.booking.ongoing`, method: "GET", token: adminToken },
      { name: "Completed Bookings (Admin)", url: `${BASE_URL}/car.booking.completed`, method: "GET", token: adminToken },
      { name: "Status All (SuperAdmin)", url: `${BASE_URL}/car.status/all`, method: "GET", token: superAdminToken },
      { name: "Users List (Admin)", url: `${BASE_URL}/users.getAll`, method: "GET", token: adminToken },
      { name: "Admins List (SuperAdmin)", url: `${BASE_URL}/auth/admin.getAllAdmins`, method: "GET", token: superAdminToken },
    ];

    for (const t of tests) {
      const start = Date.now();
      const res = await fetch(t.url, {
        method: t.method,
        headers: t.token ? { Authorization: `Bearer ${t.token}` } : {},
      });
      const duration = Date.now() - start;
      const status = res.status;
      
      let resData;
      try { resData = await res.json(); } catch { resData = "No JSON response"; }

      if (status >= 200 && status < 300) {
        console.log(`✅ [${status}] ${t.name} (${duration}ms)`);
      } else {
        console.error(`❌ [${status}] ${t.name} (${duration}ms)`);
        console.error(`   Error: ${JSON.stringify(resData)}`);
      }
    }

  } catch (err) {
    console.error("💥 Test runner error:", err);
    process.exit(1);
  }
  process.exit(0);
}

test();
