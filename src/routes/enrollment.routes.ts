import { Router, type Request } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { verifyRole, verifyToken } from "../middleware/auth.js";

const router = Router();
router.use(verifyToken);

const createSchema = z.object({ workshopId: z.string().min(1) });
const statusSchema = z.object({ status: z.enum(["APPROVED", "COMPLETED", "CANCELLED"]) });

// কোন status থেকে কোন status-এ যাওয়া যাবে
const allowedFrom = {
    APPROVED: ["PAID"],
    COMPLETED: ["APPROVED"],
    CANCELLED: ["PENDING", "PAID"],
} as const;

router.post("/", verifyRole("STUDENT"), async (req, res) => {
    const result = createSchema.safeParse(req.body);
    if (!result.success) return res.status(400).json({ message: "workshopId is required" });

    const { workshopId } = result.data;
    const studentId: string = res.locals.user.id;

    const existing = await prisma.enrollment.findUnique({
        where: { studentId_workshopId: { studentId, workshopId } },
        include: { payments: true },
    });
    if (existing && existing.status !== "CANCELLED") {
        return res.status(409).json({ message: "You have already enrolled" });
    }
    if (existing?.payments.some((p) => p.status === "SUCCESS")) {
        return res.status(409).json({ message: "Refund pending. Contact admin" });
    }

    const enrollment = await prisma.$transaction(async (tx) => {
        // সিট থাকলেই কেবল কমবে; একসাথে অনেকে চাপলেও বেশি বুকিং হবে না
        const seat = await tx.workshop.updateMany({
            where: { id: workshopId, seatsLeft: { gt: 0 }, startsAt: { gt: new Date() } },
            data: { seatsLeft: { decrement: 1 } },
        });
        if (seat.count === 0) return null;

        return tx.enrollment.upsert({
            where: { studentId_workshopId: { studentId, workshopId } },
            create: { studentId, workshopId },
            update: { status: "PENDING" },
        });
    });

    if (!enrollment) return res.status(409).json({ message: "No seat available or workshop closed" });
    res.status(201).json({ enrollment });
});

router.get("/mine", verifyRole("STUDENT"), async (_req, res) => {
    const enrollments = await prisma.enrollment.findMany({
        where: { studentId: res.locals.user.id },
        include: { workshop: true, payments: { orderBy: { createdAt: "desc" } } },
        orderBy: { createdAt: "desc" },
    });
    res.json({ enrollments });
});

router.get("/instructor", verifyRole("INSTRUCTOR"), async (_req, res) => {
    const enrollments = await prisma.enrollment.findMany({
        where: { workshop: { instructorId: res.locals.user.id } },
        include: { workshop: true, student: { select: { name: true, email: true } } },
        orderBy: { createdAt: "desc" },
    });
    res.json({ enrollments });
});

// Student শুধু নিজের PENDING, instructor নিজের workshop-এর enrollment বদলাতে পারবে
router.patch("/:id/status", verifyRole("STUDENT", "INSTRUCTOR"), async (req: Request<{ id: string }>, res) => {
    const result = statusSchema.safeParse(req.body);
    if (!result.success) return res.status(400).json({ message: "Invalid status" });

    const { status } = result.data;
    const { id: userId, role } = res.locals.user;

    const enrollment = await prisma.enrollment.findUnique({
        where: { id: req.params.id },
        include: { workshop: true },
    });
    if (!enrollment) return res.status(404).json({ message: "Enrollment not found" });

    const allowed =
        role === "STUDENT"
            ? enrollment.studentId === userId && status === "CANCELLED" && enrollment.status === "PENDING"
            : enrollment.workshop.instructorId === userId;
    if (!allowed) return res.status(403).json({ message: "You cannot do this" });

    const done = await prisma.$transaction(async (tx) => {
        const changed = await tx.enrollment.updateMany({
            where: { id: enrollment.id, status: { in: [...allowedFrom[status]] } },
            data: { status },
        });
        if (changed.count === 0) return false;

        if (status === "CANCELLED") {
            await tx.workshop.update({
                where: { id: enrollment.workshopId },
                data: { seatsLeft: { increment: 1 } },
            });
        }
        return true;
    });

    if (!done) return res.status(409).json({ message: "This status change is not allowed" });
    res.json({ message: "Status updated" });
});

// শুধু নিজের বাতিল করা, পেমেন্টহীন enrollment মুছতে পারবে
router.delete("/:id", verifyRole("STUDENT"), async (req: Request<{ id: string }>, res) => {
    const deleted = await prisma.enrollment.deleteMany({
        where: {
            id: req.params.id,
            studentId: res.locals.user.id,
            status: "CANCELLED",
            payments: { none: {} },
        },
    });
    if (deleted.count === 0) return res.status(409).json({ message: "Cannot delete this enrollment" });
    res.json({ message: "Deleted" });
});

export default router;