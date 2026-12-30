
const mongoose = require("mongoose");

const transactionSchema = new mongoose.Schema(
  {
    // Firebase user UID
    userId: {
      type: String,
      required: true,
      index: true,
    },

    // Phone number that received data
    phone: {
      type: String,
      required: true,
    },

    // Network name
    network: {
      type: String,
      enum: ["MTN", "AIRTEL", "GLO", "9MOBILE"],
      required: true,
    },

    // Provider used
    provider: {
      type: String,
      enum: [
        "SMEPLUG",
        "CLUBKONNECT",
        "RUFISDATA",
        "PAIRGATE",
        "BILLAM",
      ],
      required: true,
    },

    // Data plan reference
    dataPlan: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "DataPlan",
      required: false,
    },

    // Amount charged to user (selling price)
    amount: {
      type: Number,
      required: true,
    },

    // Internal BK9ja request ID
    requestId: {
      type: String,
      required: true,
      unique: true,
    },

    // Provider transaction reference
    // PairGate status checking uses reference_code
    providerReference: {
      type: String,
      default: null,
      index: true,
    },

    // Provider response (raw)
    providerResponse: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },

    // Transaction status
    status: {
      type: String,
      enum: ["pending", "success", "failed"],
      default: "pending",
      index: true,
    },

    // Reason for failure
    failureReason: {
      type: String,
      default: null,
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model("Transaction", transactionSchema);
