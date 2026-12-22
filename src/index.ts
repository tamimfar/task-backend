import "dotenv/config";
import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import { prisma } from "./lib/prisma.js";
import authRoutes from "./routes/auth.routes.js";
import workshopRoutes from "./routes/workshop.routes.js";
const app = express();

app.use(cors({ origin: process.env.CLIENT_URL, credentials: true }));
app.use(express.json());
app.use(cookieParser());

app.use("/api/auth", authRoutes);
app.use("/api/workshops", workshopRoutes);

app.get("/api/health", async (_req, res) => {
    const users = await prisma.user.count();
    res.json({ ok: true, users });
});



const port = process.env.PORT || 5000;
app.listen(port, () => console.log(`Server running on port ${port}`));
