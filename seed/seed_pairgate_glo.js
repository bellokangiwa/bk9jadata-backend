
require("dotenv").config();
const mongoose = require("mongoose");
const DataPlan = require("../models/DataPlan");
const plans = require("./data/pairgate_glo_plans");

async function seed() {
  try {
    await mongoose.connect(process.env.MONGO_URI);
    console.log("✅ MongoDB connected");

    await DataPlan.deleteMany({
      network: "GLO",
      provider: "PAIRGATE",
    });

    await DataPlan.insertMany(plans);

    console.log("✅ PairGate GLO plans seeded successfully");
    console.log(`✅ Total plans: ${plans.length}`);

    await mongoose.disconnect();
    process.exit(0);
  } catch (err) {
    console.error("❌ PairGate GLO seeding failed:", err.message);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  }
}

seed();
