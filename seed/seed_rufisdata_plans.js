require("dotenv").config();

const mongoose = require("mongoose");
const DataPlan = require("../models/DataPlan");

const plans = require("./data/rufisdata_recommended_plans");

async function seed() {
  try {
    if (!process.env.MONGO_URI) {
      throw new Error("MONGO_URI is missing from environment variables");
    }

    if (!Array.isArray(plans) || plans.length === 0) {
      throw new Error("No RufisData plans found");
    }

    await mongoose.connect(process.env.MONGO_URI);

    console.log("✅ MongoDB connected");

    // Remove all existing RufisData plans
    const deleteResult = await DataPlan.deleteMany({
      provider: "RUFISDATA",
    });

    console.log(
      `🗑️ Deleted ${deleteResult.deletedCount} old RufisData plans`
    );

    // Remove any old status from the plan file
    const cleanedPlans = plans.map((plan) => {
      if (
        !plan.network ||
        !plan.rufisDataId ||
        plan.costPrice == null ||
        plan.sellingPrice == null
      ) {
        throw new Error(
          `Invalid RufisData plan: ${JSON.stringify(plan)}`
        );
      }

      const { status, ...planFields } = plan;

      return {
        ...planFields,
        provider: "RUFISDATA",
        status: "active",
      };
    });

    // Insert only the plans currently in the file
    const result = await DataPlan.insertMany(cleanedPlans);

    console.log("✅ RufisData plans seeded successfully");
    console.log("Total plans inserted:", result.length);
    console.log("✅ ALL SEEDED RUFISDATA PLANS ARE ACTIVE");

  } catch (err) {
    console.error("❌ RufisData seeding failed:", err.message);
    process.exitCode = 1;

  } finally {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
  }
}

seed();