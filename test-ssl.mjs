const id = process.env.SSL_STORE_ID;
const pass = process.env.SSL_STORE_PASSWORD;
console.log("Store ID:", id ?? "নেই", "| Password আছে:", Boolean(pass));

const res = await fetch("https://sandbox.sslcommerz.com/gwprocess/v4/api.php", {
    method: "POST",
    body: new URLSearchParams({
        store_id: id, store_passwd: pass,
        total_amount: "100", currency: "BDT", tran_id: "TEST" + Date.now(),
        success_url: "http://localhost:5000/s",
        fail_url: "http://localhost:5000/f",
        cancel_url: "http://localhost:5000/c",
        product_name: "Test", product_category: "Test",
        product_profile: "non-physical-goods", shipping_method: "NO",
        cus_name: "Test", cus_email: "test@example.com", cus_add1: "Dhaka",
        cus_city: "Dhaka", cus_postcode: "1000", cus_country: "Bangladesh",
        cus_phone: "01700000000",
    }),
});
const data = await res.json();
console.log(data.status, data.failedreason);