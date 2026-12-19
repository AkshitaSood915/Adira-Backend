import http from "k6/http";
import { check, sleep } from "k6";

const BASE_URL = __ENV.BASE_URL || "http://localhost:5000";

export const options = {
  stages: [
    { duration: "15s", target: 10 },
    { duration: "30s", target: 25 },
    { duration: "15s", target: 0 },
  ],
  thresholds: {
    http_req_failed: ["rate<0.05"],
    http_req_duration: ["p(95)<2000", "p(99)<4000"],
  },
};

const QUERIES = [
  "What does Article 15 say about women?",
  "What are the functions of the National Commission for Women?",
  "What is the role of a Protection Officer under domestic violence law?",
  "What is Article 39A free legal aid?",
];

export default function () {
  const health = http.get(`${BASE_URL}/health`);
  check(health, { "health 200": (r) => r.status === 200 });

  const query = QUERIES[Math.floor(Math.random() * QUERIES.length)];
  const res = http.post(
    `${BASE_URL}/api/chat`,
    JSON.stringify({ query }),
    { headers: { "Content-Type": "application/json" } }
  );

  check(res, {
    "chat status 200": (r) => r.status === 200,
    "chat has message": (r) => Boolean(r.json("message")),
  });

  sleep(1);
}
