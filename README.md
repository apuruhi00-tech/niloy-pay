# NiloyPay — Self-Hosted Automated Payment Gateway

একটি সম্পূর্ণ সেলফ-হোস্টেড, জিরো-ডিপেন্ডেন্সি (**Node.js v22 + built-in SQLite**) বাংলাদেশি MFS পেমেন্ট গেটওয়ে (UddoktaPay / RupantorPay কম্প্যাটিবল), যাতে রয়েছে:

- **bKash, Nagad, Rocket ও Upay সাপোর্ট** (Personal Send Money, Merchant Payment, Agent Cash Out)
- **Android SMS Forwarder Webhook (`/api/sms/webhook`)**: রিয়েল-টাইম bKash/Nagad/Rocket/Upay SMS পার্সার ও অটোমেটিক TrxID + Amount ভেরিফিকেশন
- **হোস্টেড চেকআউট পেজ (`/pay/:invoiceId`)**: মোবাইল-ফ্রেন্ডলি UI, ১-ক্লিক নম্বর ও টাকা কপি, USSD হেল্পার, লাইভ অটো-পোলিং, প্রিন্টেবল রিসিট ও অটো রিডাইরেক্ট
- **হোস্টেড পেমেন্ট লিংক (`/p/:slug`)**: ফিক্সড বা ওপেন-অ্যামাউন্ট শেয়ারেবল পেমেন্ট লিংক
- **UddoktaPay v2 / Niloy Mods কম্প্যাটিবল REST API**: `POST /api/checkout-v2`, `POST /api/verify-payment` এবং অটোমেটিক Webhook ডেলিভারি + রিট্রাই লগ
- **মার্চেন্ট ও অ্যাডমিন ড্যাশবোর্ড (`/admin`)**: ভলিউম অ্যানালিটিক্স, ইনভয়েস ম্যানেজমেন্ট, SMS সিমুলেটর, API Key ম্যানেজমেন্ট ও ব্র্যান্ড কাস্টমাইজেশন

---

## ১ ক্লিকে ফ্রি লাইভ হোস্ট করুন (Render.com)

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/apuruhi00-tech/niloy-pay)

1. উপরের **Deploy to Render** বাটনে ক্লিক করুন (অথবা [render.com](https://render.com)-এ **New → Blueprint** থেকে `apuruhi00-tech/niloy-pay` সিলেক্ট করুন)।
2. **Apply** চাপুন — ১–২ মিনিটের মধ্যেই আপনার লাইভ গেটওয়ে `https://niloy-pay.onrender.com` তৈরি হয়ে যাবে।
3. লাইভ হওয়ার পর `/admin` পেজে লগইন করে **সেটিংস** থেকে অ্যাডমিন পাসওয়ার্ড পরিবর্তন করুন এবং **পেমেন্ট মেথড** থেকে আপনার নিজের bKash/Nagad/Rocket/Upay নম্বর বসিয়ে নিন।

---

## লোকাল রান করার নিয়ম

**Node.js v22+** থাকলেই কোনো `npm install` ছাড়াই চলবে:

```bash
npm start
```

ডিফল্ট পোর্ট: `3000` (`PORT=4000 npm start` দিয়ে পোর্ট বদলানো যাবে)।

## ডিফল্ট অ্যাডমিন লগইন

- **URL**: `/admin`
- **Email**: `admin@niloypay.shop`
- **Password**: `admin123` *(লাইভ করার সাথে সাথে পরিবর্তন করে নিন; অথবা এনভায়রনমেন্ট ভ্যারিয়েবল `ADMIN_EMAIL` / `ADMIN_PASSWORD` ব্যবহার করুন)*

---

## Android SMS Forwarder সেটআপ (অটো ভেরিফিকেশন)

1. অ্যাডমিন প্যানেলে লগইন করে **Android SMS অটো-ভেরিফাই** ট্যাবে যান এবং আপনার **Webhook URL (Token সহ)** কপি করুন।
2. আপনার অ্যান্ড্রয়েড ফোনে **SMS Forwarder**, **MacroDroid**, অথবা **Tasker** অ্যাপে একটি রুল তৈরি করুন (Sender: `bKash`, `NAGAD`, `16216`, `upay`)।
3. HTTP `POST` রিকোয়েস্টে নিচের JSON বডি পাঠান:

```json
{
  "sender": "%from%",
  "message": "%text%",
  "device": "My Android"
}
```

---

## Niloy Mods বা অন্য ওয়েবসাইটে কানেক্ট করার নিয়ম

আপনার **Niloy Mods** অ্যাডমিন প্যানেলের **Payment Gateway Settings**-এ গিয়ে **External Gateway** মোড অন করুন এবং বসান:
- **Gateway API URL**: `https://your-niloy-pay-domain/api/checkout-v2`
- **Gateway API Key**: NiloyPay ড্যাশবোর্ডের **API Key ও Webhooks** ট্যাব থেকে তৈরি করা `np_live_...` কী।
