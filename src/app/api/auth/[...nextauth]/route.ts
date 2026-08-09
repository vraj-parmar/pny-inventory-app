import { handlers } from "@/lib/auth";

export const { GET, POST } = handlers;

// Auth.js needs the Node runtime: the Prisma adapter talks to Postgres over TCP.
export const runtime = "nodejs";
