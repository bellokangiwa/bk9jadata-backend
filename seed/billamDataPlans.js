require("dotenv").config();
const mongoose = require("mongoose");
const DataPlan = require("../models/DataPlan");

const billamPlans = [
  {
    network: "MTN",
    provider: "BILLAM",
    category: "SME",
    planType: "WEEKLY",
    name: "MTN SME 500MB",
    durationDays: 7,
    billamPlanId: 26,
    costPrice: 288,
    sellingPrice: 300,
    status: "active",
  },
  {
    network: "MTN",
    provider: "BILLAM",
    category: "SME",
    planType: "WEEKLY",
    name: "MTN SME 1GB",
    durationDays: 7,
    billamPlanId: 30,
    costPrice: 448,
    sellingPrice: 450,
    status: "active",
  },
  {
    network: "MTN",
    provider: "BILLAM",
    category: "SME",
    planType: "WEEKLY",
    name: "MTN SME 2GB",
    durationDays: 30,
    billamPlanId: 32,
    costPrice: 898,
    sellingPrice: 950,
    status: "active",
  },
  {
    network: "MTN",
    provider: "BILLAM",
    category: "SME",
    planType: "WEEKLY",
    name: "MTN SME 3GB",
    durationDays: 30,
    billamPlanId: 34,
    costPrice: 1098,
    sellingPrice: 1200,
    status: "active",
  },
  {
    network: "MTN",
    provider: "BILLAM",
    category: "SME",
    planType: "MONTHLY",
    name: "MTN SME 5GB",
    durationDays: 30,
    billamPlanId: 36,
    costPrice: 1548,
    sellingPrice: 2000,
    status: "active",
  },
  {
    network: "MTN",
    provider: "BILLAM",
    category: "SME",
    planType: "MONTHLY",
    name: "MTN SME 10GB",
    durationDays: 30,
    billamPlanId: 265,
    costPrice: 3198,
    sellingPrice: 3500,
    status: "active",
  },
];

async function seedBillamPlans() {
  try {
    await mongoose.connect(process.env.MONGO_URI);

    for (const plan of billamPlans) {
      await DataPlan.findOneAndUpdate(
        {
          provider: "BILLAM",
          billamPlanId: plan.billamPlanId,
        },
        { $set: plan },
        { upsert: true, new: true, runValidators: true }
      );
    }

    console.log("✅ Billam MTN SME plans seeded successfully.");
    console.log(`Total plans: ${billamPlans.length}`);
  } catch (error) {
    console.error("❌ Billam seed error:", error);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

seedBillamPlans();
