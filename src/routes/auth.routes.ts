import { Router, type Response } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { OAuth2Client } from "google-auth-library";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { verifyToken } from "../middleware/auth.js";

const router = Router();
const googleClient = new OAuth2Client();

const registerSchema = z.object({
    name: z.string().trim().min(2),
    email: z.email().toLowerCase(),
    password: z.string().min(6).max(72),
});
const loginSchema = registerSchema.pick({ email: true, password: true });
const googleSchema = z.object({ credential: z.string().min(1) });

const cookieOptions = {
    httpOnly: true, // JavaScript token পড়তে পারবে না
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
};

type SafeUser = { id: string; name: string; email: string; role: string };

function sendToken(res: Response, user: SafeUser, status = 200) {
    const token = jwt.sign({ sub: user.id }, process.env.JWT_SECRET!, { expiresIn: "7d" });
    res.cookie("token", token, { ...cookieOptions, maxAge: 7 * 24 * 60 * 60 * 1000 });
    const { id, name, email, role } = user;
    res.status(status).json({ user: { id, name, email, role } });
}

router.post("/register", async (req, res) => {
    const result = registerSchema.safeParse(req.body);
    if (!result.success) return res.status(400).json({ message: z.prettifyError(result.error) });

    const { name, email, password } = result.data;
    const exists = await prisma.user.findUnique({ where: { email } });
    if (exists) return res.status(409).json({ message: "Email already registered" });

    const user = await prisma.user.create({
        data: { name, email, password: await bcrypt.hash(password, 10) },
    });
    sendToken(res, user, 201);
});

router.post("/login", async (req, res) => {
    const result = loginSchema.safeParse(req.body);
    if (!result.success) return res.status(400).json({ message: z.prettifyError(result.error) });

    const { email, password } = result.data;
    const user = await prisma.user.findUnique({ where: { email } });
    if (!user?.password || !(await bcrypt.compare(password, user.password))) {
        return res.status(401).json({ message: "Wrong email or password" });
    }
    if (user.isBlocked) return res.status(403).json({ message: "Your account is blocked" });
    sendToken(res, user);
});

router.post("/google", async (req, res) => {
    const result = googleSchema.safeParse(req.body);
    if (!result.success) return res.status(400).json({ message: "Missing Google credential" });

    const ticket = await googleClient
        .verifyIdToken({ idToken: result.data.credential, audience: process.env.GOOGLE_CLIENT_ID! })
        .catch(() => null);
    const profile = ticket?.getPayload();
    if (!profile?.email || !profile.email_verified) {
        return res.status(401).json({ message: "Google login failed" });
    }

    const email = profile.email.toLowerCase();
    const user = await prisma.user.upsert({
        where: { email },
        update: {},
        create: { email, name: profile.name ?? email },
    });
    if (user.isBlocked) return res.status(403).json({ message: "Your account is blocked" });
    sendToken(res, user);
});

router.get("/me", verifyToken, (_req, res) => {
    res.json({ user: res.locals.user });
});

router.post("/logout", (_req, res) => {
    res.clearCookie("token", cookieOptions);
    res.json({ message: "Logged out" });
});

export default router;