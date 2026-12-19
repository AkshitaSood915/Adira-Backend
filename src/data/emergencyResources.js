import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RESOURCES_PATH = path.resolve(__dirname, "../../data/emergency_resources.json");

let cachedData = null;

export function getEmergencyResources() {
  if (!cachedData) {
    const raw = fs.readFileSync(RESOURCES_PATH, "utf8");
    cachedData = JSON.parse(raw);
  }
  return cachedData;
}

export function selectRelevantResources(categoryHints = []) {
  const { resources } = getEmergencyResources();
  const baseIds = new Set(["emergency-112", "women-helpline-181"]);

  for (const hint of categoryHints) {
    if (hint === "cyber_safety") baseIds.add("cyber-crime-1930");
    if (hint === "legal_support" || hint === "legal_aid") {
      baseIds.add("ncw-helpline");
      baseIds.add("nalsa-15100");
    }
    if (hint === "mental_health") baseIds.add("tele-manas-14416");
    if (hint === "child_safety") baseIds.add("childline-1098");
    if (hint === "police") baseIds.add("police-100");
  }

  return resources.filter((r) => baseIds.has(r.id));
}
