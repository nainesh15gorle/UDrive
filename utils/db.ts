// import { drizzle } from "drizzle-orm/postgres-js";
// import process from "node:process";
// import postgres from "postgres";

// export const db = drizzle(
//   postgres({
//     // host: process.env.HOST!,
//     // user: process.env.USER_NAME!,
//     // password: process.env.PASSWORD!,
//     // port: Number(process.env.PORT!),
//     // database: process.env.DATABASE!,
//     HOST="localhost",
// USER_NAME="postgres",
// PASSWORD="1234",
// PORT="5432",
// DATABASE="udrive"
//   }),
// );

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

export const db = drizzle(
  postgres({
    host: "localhost",
    user: "postgres",
    password: "1234",
    port: 5432,
    database: "udrive",
  })
);
