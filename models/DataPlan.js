
const mongoose = require("mongoose");

const dataPlanSchema = new mongoose.Schema(
  {
    // =========================
    // NETWORK
    // =========================
    network: {
      type: String,
      required: true,
      enum: ["MTN", "AIRTEL", "GLO", "9MOBILE"],
    },

    // =========================
    // PROVIDER
    // =========================
    provider: {
      type: String,
      required: true,
      enum: [
        "SMEPLUG",
        "CLUBKONNECT",
        "RUFISDATA",
        "PAIRGATE",
        "BILLAM",
      ],
    },

    // =========================
    // CATEGORY
    // =========================
    category: {
      type: String,
      required: true,
      enum: [
        "SME",
        "CORPORATE",
        "DIRECT",
        "AWOOF",
        "GIFTING",
        "SOCIAL",
        "SHARE",
      ],
    },

    // =========================
    // PLAN TYPE
    // =========================
    planType: {
      type: String,
      required: true,
      enum: [
        "DAILY",
        "WEEKLY",
        "BIWEEKLY",
        "MONTHLY",
      ],
    },

    // =========================
    // DISPLAY NAME
    // =========================
    name: {
      type: String,
      required: true,
    },

    // =========================
    // EXACT VALIDITY IN DAYS
    // =========================
    durationDays: {
      type: Number,
      default: null,
      min: 1,
    },

    // =========================
    // SMEPLUG FIELDS
    // =========================
    apiCode: {
      type: String,
      default: null,
    },

    smeplugNetworkId: {
      type: Number,
      default: null,
    },

    smeplugPlanId: {
      type: Number,
      default: null,
    },

    // =========================
    // CLUBKONNECT FIELDS
    // =========================
    dataValue: {
      type: Number,
      default: null,
    },

    // =========================
    // RUFISDATA FIELDS
    // =========================
    rufisDataId: {
      type: Number,
      default: null,
    },

    rufisNetworkId: {
      type: Number,
      default: null,
    },

    rufisPlanType: {
      type: String,
      default: null,
    },

    // =========================
    // PAIRGATE FIELDS
    // =========================
    pairgatePlanId: {
      type: String,
      default: null,
    },

    // =========================
    // BILLAM FIELDS
    // =========================
    billamPlanId: {
      type: Number,
      default: null,
    },

    // =========================
    // PRICING
    // =========================
    costPrice: {
      type: Number,
      required: true,
      min: 0,
    },

    sellingPrice: {
      type: Number,
      required: true,
      min: 0,
    },

    // =========================
    // STATUS
    // =========================
    status: {
      type: String,
      enum: ["active", "disabled"],
      default: "active",
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model("DataPlan", dataPlanSchema);
