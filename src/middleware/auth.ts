import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { prisma } from "../lib/prisma.js";
import type { Role } from "../generated/prisma/client.js";

export async function verifyToken(req: Request, res: Response, next: NextFunction) {
    const token = req.cookies?.token;
    if (!token) return res.status(401).json({ message: "Please login first" });

    let userId: string;
    try {
        const payload = jwt.verify(token, process.env.JWT_SECRET!) as { sub: string };
        userId = payload.sub;
    } catch {
        return res.status(401).json({ message: "Invalid or expired token" });
    }

    // প্রতিবার database থেকে পড়ি, যাতে block বা role বদল সাথে সাথে কাজ করে
    const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, name: true, email: true, role: true, isBlocked: true },
    });

    if (!user) return res.status(401).json({ message: "User not found" });
    if (user.isBlocked) return res.status(403).json({ message: "Your account is blocked" });

    res.locals.user = user;
    next();
}

export function verifyRole(...roles: Role[]) {
    return (_req: Request, res: Response, next: NextFunction) => {
        if (!roles.includes(res.locals.user.role)) {
            return res.status(403).json({ message: "You do not have permission" });
        }
        next();
    };
}