import { randomUUID } from "node:crypto";
import { Router, type Request, type Response } from "express";
import { prisma } from "../lib/prisma.js";
import { verifyRole, verifyToken } from "../middleware/auth.js";

const router = Router();
const SSL_URL = "https://sandbox.sslcommerz.com";

router.post("/init/:enrollmentId", verifyToken, verifyRole("STUDENT"), async (req: Request<{ enrollmentId: string }>, res) => {
    const user = res.locals.user;
    const enrollment = await prisma.enrollment.findFirst({
        where: { id: req.params.enrollmentId, studentId: user.id, status: "PENDING" },
        include: { workshop: true },
    });
    if (!enrollment) return res.status(404).json({ message: "No pending enrollment found" });

    // দাম সবসময় database থেকে, client থেকে নয়
    const amount = enrollment.workshop.price;
    const tranId = randomUUID().replaceAll("-", "").slice(0, 30);
    await prisma.payment.create({ data: { tranId, amount, enrollmentId: enrollment.id } });

    const callback = `${process.env.SERVER_URL}/api/payments`;
    const response = await fetch(`${SSL_URL}/gwprocess/v4/api.php`, {
        method: "POST",
        body: new URLSearchParams({
            store_id: process.env.SSL_STORE_ID!,
            store_passwd: process.env.SSL_STORE_PASSWORD!,
            total_amount: String(amount),
            currency: "BDT",
            tran_id: tranId,
            success_url: `${callback}/success`,
            fail_url: `${callback}/fail`,
            cancel_url: `${callback}/cancel`,
            ipn_url: `${callback}/ipn`,
            product_name: enrollment.workshop.title,
            product_category: "Workshop",
            product_profile: "non-physical-goods",
            shipping_method: "NO",
            num_of_item: "1",
            cus_name: user.name,
            cus_email: user.email,
            cus_add1: "Dhaka",
            cus_city: "Dhaka",
            cus_postcode: "1000",
            cus_country: "Bangladesh",
            cus_phone: "01700000000", // sandbox-এর জন্য নমুনা
        }),
    });

    const data = (await response.json()) as { status?: string; GatewayPageURL?: string };
    if (data.status !== "SUCCESS" || !data.GatewayPageURL) {
        return res.status(502).json({ message: "Could not start payment" });
    }
    res.json({ url: data.GatewayPageURL });
});

// SSLCommerz-কে আবার জিজ্ঞেস করে পেমেন্ট সত্যি কিনা যাচাই
async function confirmPayment(tranId?: string, valId?: string) {
    if (!tranId || !valId) return false;
    const payment = await prisma.payment.findUnique({ where: { tranId } });
    if (!payment) return false;

    const query = new URLSearchParams({
        val_id: valId,
        store_id: process.env.SSL_STORE_ID!,
        store_passwd: process.env.SSL_STORE_PASSWORD!,
        format: "json",
    });
    const response = await fetch(`${SSL_URL}/validator/api/validationserverAPI.php?${query}`);
    const data = (await response.json()) as {
        status?: string;
        tran_id?: string;
        currency_type?: string;
        currency_amount?: string;
    };

    const valid =
        (data.status === "VALID" || data.status === "VALIDATED") &&
        data.tran_id === tranId &&
        data.currency_type === "BDT" &&
        Number(data.currency_amount) === payment.amount;
    if (!valid) return false;

    await prisma.$transaction([
        prisma.payment.update({ where: { tranId }, data: { status: "SUCCESS" } }),
        prisma.enrollment.updateMany({
            where: { id: payment.enrollmentId, status: "PENDING" },
            data: { status: "PAID" },
        }),
    ]);
    return true;
}

function backToClient(res: Response, result: "success" | "failed" | "cancelled") {
    res.redirect(303, `${process.env.CLIENT_URL}/dashboard/student?payment=${result}`);
}

async function markUnpaid(tranId: string | undefined, status: "FAILED" | "CANCELLED") {
    if (!tranId) return;
    await prisma.payment.updateMany({ where: { tranId, status: "PENDING" }, data: { status } });
}

router.post("/success", async (req, res) => {
    const ok = await confirmPayment(req.body?.tran_id, req.body?.val_id);
    backToClient(res, ok ? "success" : "failed");
});

router.post("/fail", async (req, res) => {
    await markUnpaid(req.body?.tran_id, "FAILED");
    backToClient(res, "failed");
});

router.post("/cancel", async (req, res) => {
    await markUnpaid(req.body?.tran_id, "CANCELLED");
    backToClient(res, "cancelled");
});

router.post("/ipn", async (req, res) => {
    await confirmPayment(req.body?.tran_id, req.body?.val_id);
    res.sendStatus(200);
});

export default router;