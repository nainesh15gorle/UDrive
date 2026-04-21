import { safeParseAsync } from "valibot";
import { carStatusSchema } from "../schema/car";

export const toTitleCase = (str: string) => {
  return str.replace(
    /\w\S*/g,
    (txt) => txt.charAt(0).toUpperCase() + txt.slice(1).toLowerCase()
  );
};

export const getCarStatus = async (boxId: string) => {
  const response = await fetch(process.env.TRACKER_API_URL!);
  const raw = (await response.json()) as {
    BoxId: string;
  }[];
  const carStatus = await safeParseAsync(
    carStatusSchema,
    raw.find((item) => item.BoxId === boxId)
  );
  return carStatus;
};
