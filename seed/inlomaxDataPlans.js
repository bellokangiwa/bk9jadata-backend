
require("dotenv").config();

const mongoose = require("mongoose");
const DataPlan = require("../models/DataPlan");

const inlomaxPlans = [
  {
    network: "MTN",
    provider: "INLOMAX",
    category: "SME",
    planType: "WEEKLY",
    name: "MTN SME 500MB",
    durationDays: 7,
    inlomaxServiceId: "97",
    costPrice: 260,
    sellingPrice: 270,
    status: "active",
  },
  {
    network: "MTN",
    provider: "INLOMAX",
    category: "SME",
    planType: "WEEKLY",
    name: "MTN SME 1GB",
    durationDays: 7,
    inlomaxServiceId: "240",
    costPrice: 435,
    sellingPrice: 440,
    status: "active",
  },
  {
    network: "MTN",
    provider: "INLOMAX",
    category: "SME",
    planType: "WEEKLY",
    name: "MTN SME 2GB",
    durationDays: 7,
    inlomaxServiceId: "265",
    costPrice: 800,
    sellingPrice: 850,
    status: "active",
  },
];

async function seedInlomaxPlans() {
  try {
    if (!process.env.MONGO_URI) {
      throw new Error("MONGO_URI is missing from your .env file");
    }

    await mongoose.connect(process.env.MONGO_URI);

    for (const plan of inlomaxPlans) {
      await DataPlan.findOneAndUpdate(
        {
          provider: "INLOMAX",
          inlomaxServiceId: plan.inlomaxServiceId,
        },
        { $set: plan },
        {
          upsert: true,
          new: true,
          runValidators: true,
        }
      );
    }

    console.log("Inlomax MTN SME plans seeded successfully.");
    console.log(`Total plans: ${inlomaxPlans.length}`);
  } catch (error) {
    console.error("Inlomax seed error:", error);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

seedInlomaxPlans();
