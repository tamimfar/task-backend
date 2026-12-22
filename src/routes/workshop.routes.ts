import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { verifyRole, verifyToken } from "../middleware/auth.js";

const router = Router();

const workshopSchema = z.object({
    title: z.string().trim().min(3),
    description: z.string().trim().min(10),
    category: z.string().trim().min(2),
    price: z.number().int().min(10),
    seatsLeft: z.number().int().min(0),
    startsAt: z.coerce.date(),
});

const listSchema = z.object({
    search: z.string().trim().optional(),
    category: z.string().trim().optional(),
    sort: z.enum(["newest", "price_asc", "price_desc"]).default("newest"),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(9),
});

const orderByMap = {
    newest: { createdAt: "desc" },
    price_asc: { price: "asc" },
    price_desc: { price: "desc" },
} as const;

const instructor = { select: { id: true, name: true } };

// তালিকা: server-side search, filter, sort, pagination
router.get("/", async (req, res) => {
    const result = listSchema.safeParse(req.query);
    if (!result.success) return res.status(400).json({ message: z.prettifyError(result.error) });

    const { search, category, sort, page, limit } = result.data;
    const where = {
        ...(search && { title: { contains: search, mode: "insensitive" as const } }),
        ...(category && { category }),
    };

    const [workshops, total] = await Promise.all([
        prisma.workshop.findMany({
            where,
            orderBy: orderByMap[sort],
            skip: (page - 1) * limit,
            take: limit,
            include: { instructor },
        }),
        prisma.workshop.count({ where }),
    ]);

    res.json({ workshops, total, page, totalPages: Math.ceil(total / limit) });
});

// Instructor-এর নিজের workshop ("/:id" এর আগে রাখতে হবে)
router.get("/mine", verifyToken, verifyRole("INSTRUCTOR"), async (_req, res) => {
    const workshops = await prisma.workshop.findMany({
        where: { instructorId: res.locals.user.id },
        orderBy: { createdAt: "desc" },
    });
    res.json({ workshops });
});

router.get("/:id", async (req: Request<{ id: string }>, res) => {
    const workshop = await prisma.workshop.findUnique({
        where: { id: req.params.id },
        include: { instructor },
    });
    if (!workshop) return res.status(404).json({ message: "Workshop not found" });
    res.json({ workshop });
});

router.post("/", verifyToken, verifyRole("INSTRUCTOR"), async (req, res) => {
    const result = workshopSchema.safeParse(req.body);
    if (!result.success) return res.status(400).json({ message: z.prettifyError(result.error) });

    const workshop = await prisma.workshop.create({
        data: { ...result.data, instructorId: res.locals.user.id },
    });
    res.status(201).json({ workshop });
});

// মালিকানা যাচাই: নিজের workshop না হলে বদলানো যাবে না
async function findOwned(id: string, res: Response) {
    const workshop = await prisma.workshop.findUnique({ where: { id } });
    if (!workshop) {
        res.status(404).json({ message: "Workshop not found" });
        return null;
    }
    if (workshop.instructorId !== res.locals.user.id) {
        res.status(403).json({ message: "This is not your workshop" });
        return null;
    }
    return workshop;
}

router.patch("/:id", verifyToken, verifyRole("INSTRUCTOR"), async (req: Request<{ id: string }>, res) => {
    const result = workshopSchema.partial().safeParse(req.body);
    if (!result.success) return res.status(400).json({ message: z.prettifyError(result.error) });
    if (!(await findOwned(req.params.id, res))) return;

    const workshop = await prisma.workshop.update({ where: { id: req.params.id }, data: result.data });
    res.json({ workshop });
});

router.delete("/:id", verifyToken, verifyRole("INSTRUCTOR"), async (req: Request<{ id: string }>, res) => {
    if (!(await findOwned(req.params.id, res))) return;

    const enrolled = await prisma.enrollment.count({ where: { workshopId: req.params.id } });
    if (enrolled > 0) {
        return res.status(409).json({ message: "Cannot delete: students have enrolled" });
    }

    await prisma.workshop.delete({ where: { id: req.params.id } });
    res.json({ message: "Workshop deleted" });
});

export default router;
