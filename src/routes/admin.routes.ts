import { Router, type Request } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { verifyRole, verifyToken } from "../middleware/auth.js";

const router = Router();
router.use(verifyToken, verifyRole("ADMIN")); // এই ফাইলের সব route শুধু admin-এর

const updateUserSchema = z.object({
    role: z.enum(["STUDENT", "INSTRUCTOR", "ADMIN"]).optional(),
    isBlocked: z.boolean().optional(),
});

router.get("/stats", async (_req, res) => {
    const [users, workshops, enrollments, revenue] = await Promise.all([
        prisma.user.count(),
        prisma.workshop.count(),
        prisma.enrollment.count(),
        prisma.payment.aggregate({ where: { status: "SUCCESS" }, _sum: { amount: true } }),
    ]);
    res.json({ users, workshops, enrollments, revenue: revenue._sum.amount ?? 0 });
});

router.get("/users", async (_req, res) => {
    const users = await prisma.user.findMany({
        select: { id: true, name: true, email: true, role: true, isBlocked: true },
        orderBy: { createdAt: "desc" },
    });
    res.json({ users });
});

router.patch("/users/:id", async (req: Request<{ id: string }>, res) => {
    const result = updateUserSchema.safeParse(req.body);
    if (!result.success) return res.status(400).json({ message: "Invalid data" });

    // admin নিজেকে যেন ভুলে block বা demote না করে
    if (req.params.id === res.locals.user.id) {
        return res.status(400).json({ message: "You cannot change your own account" });
    }

    const changed = await prisma.user.updateMany({ where: { id: req.params.id }, data: result.data });
    if (changed.count === 0) return res.status(404).json({ message: "User not found" });
    res.json({ message: "User updated" });
});

router.get("/payments", async (_req, res) => {
    const payments = await prisma.payment.findMany({
        include: {
            enrollment: {
                include: {
                    student: { select: { name: true, email: true } },
                    workshop: { select: { title: true } },
                },
            },
        },
        orderBy: { createdAt: "desc" },
    });
    res.json({ payments });
});

export default router;