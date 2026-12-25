const axios = require("axios");
const DataPlan = require("../models/DataPlan");
const Transaction = require("../models/Transaction");
const { debitWallet, creditWalletIdempotent } = require("./walletController");
const { clubKonnectNetworkMap } = require("../utils/networkMapper");
const { rechargeCardNetworkMap } = require("../utils/networkMapper");
const smeplugService = require("../services/smeplugService");
const clubKonnectService = require("../services/clubkonnectService");
const rufisDataService = require("../services/rufisdataService");

// ================= HELPERS =================
// Generates a unique request ID for each transaction
function generateRequestID() {
  return "BK9JA_" + Date.now() + "_" + Math.floor(Math.random() * 10000);
}

// ================== GET AIRTIME SERVICES ==================
exports.getAirtimeServices = async (req, res) => {
  try {
    // Fetch airtime services from ClubKonnect API
    const response = await axios.get(
      `${process.env.CLUBKONNECT_DISCOUNT_URL}?UserID=${process.env.CLUBKONNECT_USER_ID}`
    );
    res.json(response.data);
  } catch (err) {
    res.status(500).json({ error: err.response?.data || err.message });
  }
};
function calculateDiscount(network, amount) {
  const discounts = {
    MTN: 2,
    AIRTEL: 2,
    GLO: 6,
    "9MOBILE": 5,
  };

  return amount - (discounts[network] || 0);
}

// ================== BUY AIRTIME ==================

// ================== BUY AIRTIME (SMEPLUG) ==================
exports.buyAirtime = async (req, res) => {
  let uid;
  let requestId;
  let amountKobo = 0;
  let walletDebited = false;

  try {
    // 1. AUTHENTICATION
    uid = req.auth?.uid;

    if (!uid) {
      return res.status(401).json({
        success: false,
        error: "Unauthorized",
      });
    }

    // 2. INPUT VALIDATION
    const network = req.body.network?.toUpperCase();
    const amount = Number(req.body.amount);
    const phone = req.body.phone;

    if (!network || !amount || !phone) {
      return res.status(400).json({
        success: false,
        error: "Missing required fields",
      });
    }

    if (!Number.isFinite(amount) || amount < 50) {
      return res.status(400).json({
        success: false,
        error: "Minimum airtime purchase is ₦50",
      });
    }

    // 3. SMEPLUG NETWORK MAPPING
    const smeplugNetworkMap = {
      MTN: 1,
      AIRTEL: 2,
      GLO: 3,
      "9MOBILE": 4,
    };

    const networkId = smeplugNetworkMap[network];

    if (!networkId) {
      return res.status(400).json({
        success: false,
        error: "Invalid network",
      });
    }

    // 4. GENERATE REQUEST ID
    requestId = generateRequestID();

    // Preserve existing airtime pricing
    const finalAmount = calculateDiscount(network, amount);

    amountKobo = Math.round(finalAmount * 100);

    // 5. DEBIT USER WALLET
    const debitResult = await debitWallet(
      uid,
      requestId,
      amountKobo,
      {
        purpose: "buy_airtime",
        network,
        phone,
        provider: "SMEPLUG",
      }
    );

    if (!debitResult.success) {
      return res.status(400).json({
        success: false,
        error: "Insufficient wallet balance",
      });
    }

    walletDebited = true;

    console.log("SMEPLUG AIRTIME WALLET DEBIT:", {
      uid,
      requestId,
      network,
      amount,
      amountKobo,
    });

    // 6. CALL SMEPLUG PROVIDER
    const providerResponse = await smeplugService.buyAirtime({
      network_id: networkId,
      phone,
      amount,
      request_id: requestId,
    });

    console.log(
      "NORMALIZED SMEPLUG AIRTIME RESPONSE:",
      JSON.stringify(providerResponse, null, 2)
    );

    // 7. PROVIDER SUCCESS
    if (providerResponse?.status === "success") {
      await Transaction.create({
        userId: uid,
        orderId: providerResponse.reference,
        phone,
        network,
        provider: "SMEPLUG",
        amount,
        requestId,
        status: "success",
        providerResponse:
          providerResponse.raw || providerResponse,
      });

      return res.status(200).json({
        success: true,
        message:
          providerResponse.message ||
          "Airtime purchase successful",
        requestId,
        orderId: providerResponse.reference,
      });
    }

    // 8. PROVIDER FAILURE / UNCERTAIN RESULT
    if (providerResponse?.status === "failed") {

      const raw = providerResponse.raw;

      // Only refund when the provider explicitly
      // reports that the transaction was rejected.
      const explicitlyRejected =
        raw?.status === false ||
        raw?.success === false;

      if (explicitlyRejected) {
        await creditWalletIdempotent(
          uid,
          "REFUND-" + requestId,
          amountKobo,
          {
            reason: "smeplug_airtime_failed",
          }
        );

        return res.status(400).json({
          success: false,
          error:
            providerResponse.error ||
            "Airtime purchase failed",
          detail: raw,
        });
      }

      // Unknown outcome: preserve the debit.
      // Do not risk a duplicate purchase or double refund.
      await Transaction.create({
        userId: uid,
        phone,
        network,
        provider: "SMEPLUG",
        amount,
        requestId,
        status: "pending",
        providerResponse:
          raw || providerResponse,
      });

      return res.status(200).json({
        success: true,
        pending: true,
        message:
          "Airtime purchase is being verified. Please do not retry yet.",
        requestId,
      });
    }

    throw new Error("Unexpected SMEPlug response");

  } catch (err) {
    console.error(
      "BUY SMEPLUG AIRTIME ERROR:",
      err.response?.data || err.message
    );

    // Do not automatically refund an uncertain
    // provider outcome.
    if (walletDebited && uid && requestId) {
      try {
        await Transaction.create({
          userId: uid,
          phone: req.body.phone,
          network: req.body.network,
          provider: "SMEPLUG",
          amount: Number(req.body.amount),
          requestId,
          status: "pending",
          providerResponse: {
            error: err.message,
          },
        });
      } catch (saveError) {
        console.error(
          "SMEPLUG PENDING TRANSACTION SAVE ERROR:",
          saveError
        );
      }
    }

    return res.status(500).json({
      success: false,
      pending: walletDebited,
      error: walletDebited
        ? "Airtime result is uncertain. Please contact support before retrying."
        : "Internal server error",
      requestId,
    });
  }
};
// ================== BUY DATA ==================
exports.buyData = async (req, res) => {

  let uid;
  let requestId;
  let amountKobo = 0;
  let walletDebited = false;

  try {

    // ==================================================
    // 1. AUTHENTICATION
    // ==================================================

    uid = req.auth?.uid;

    if (!uid) {
      return res.status(401).json({
        status: false,
        error: "Unauthorized",
      });
    }

    // ==================================================
    // 2. INPUT
    // ==================================================

    const { planId, phone, portedNumber = true } = req.body;

    if (!planId || !phone) {
      return res.status(400).json({
        status: false,
        error: "planId and phone are required",
      });
    }

    // ==================================================
    // 3. GET DATA PLAN
    // ==================================================

    const plan = await DataPlan.findById(planId);

    if (!plan || plan.status !== "active") {
      return res.status(404).json({
        status: false,
        error: "Data plan not available",
      });
    }

    // ==================================================
    // 4. GENERATE ONE REQUEST ID
    // ==================================================

    requestId = generateRequestID();

    amountKobo = Math.round(
      Number(plan.sellingPrice) * 100
    );

    // ==================================================
    // 5. DEBIT USER WALLET
    // ==================================================

    const debitResult = await debitWallet(
      uid,
      requestId,
      amountKobo,
      {
        purpose: "buy_data",
        planId: plan._id.toString(),
      }
    );

    if (!debitResult.success) {

      return res.status(400).json({
        status: false,
        error: "Insufficient wallet balance",
      });
    }

    walletDebited = true;

    console.log(
      "DATA WALLET DEBIT SUCCESS:",
      {
        uid,
        requestId,
        amountKobo,
        provider: plan.provider,
      }
    );

    // ==================================================
    // 6. CALL PROVIDER
    // ==================================================

    let providerResponse;

    try {

      // ==================================================
      // CLUBKONNECT
      // ==================================================

      if (
        String(plan.provider).toUpperCase() ===
        "CLUBKONNECT"
      ) {

        const mappedNetwork =
          clubKonnectNetworkMap[
            String(plan.network).toUpperCase()
          ];

        if (!mappedNetwork) {

          await creditWalletIdempotent(
            uid,
            "REFUND-" + requestId,
            amountKobo,
            {
              reason: "invalid_network_mapping",
            }
          );

          return res.status(400).json({
            status: false,
            error: "Invalid network for ClubKonnect",
          });
        }

        providerResponse =
          await clubKonnectService.buyData({

            network: mappedNetwork,

            dataplan: plan.dataValue,

            phone,

            request_id: requestId,
          });
      }

      // ==================================================
      // SMEPLUG
      // ==================================================

      else if (
        String(plan.provider).toUpperCase() ===
        "SMEPLUG"
      ) {

        if (
          !plan.smeplugNetworkId ||
          !plan.smeplugPlanId
        ) {

          await creditWalletIdempotent(
            uid,
            "REFUND-" + requestId,
            amountKobo,
            {
              reason: "smeplug_config_error",
            }
          );

          return res.status(400).json({
            status: false,
            error:
              "SMEPlug plan not configured properly",
            note:
              "Missing networkId or planId",
          });
        }

        providerResponse =
          await smeplugService.buyData({

            network_id:
              plan.smeplugNetworkId,

            plan_id:
              plan.smeplugPlanId,

            phone,

            request_id: requestId,
          });
      }

      // ==================================================
      // RUFISDATA
      // ==================================================

      else if (
        String(plan.provider).toUpperCase() ===
        "RUFISDATA"
      ) {

        const rufisNetworkId = Number(plan.rufisNetworkId);
        const rufisPlanId = Number(plan.rufisDataId);

        if (
          !Number.isInteger(rufisNetworkId) ||
          rufisNetworkId <= 0 ||
          !Number.isInteger(rufisPlanId) ||
          rufisPlanId <= 0
        ) {

          await creditWalletIdempotent(
            uid,
            "REFUND-" + requestId,
            amountKobo,
            { reason: "rufisdata_config_error" }
          );

          return res.status(400).json({
            status: false,
            error: "RufisData plan is not configured properly",
            note: "Missing or invalid rufisNetworkId or rufisDataId",
          });
        }

        providerResponse = await rufisDataService.buyData({
          network: rufisNetworkId,
          planId: rufisPlanId,
          phone,
          portedNumber: portedNumber === true || String(portedNumber).toLowerCase() === "true",
        });
      }

      // ==================================================
      // UNKNOWN PROVIDER
      // ==================================================

      else {

        await creditWalletIdempotent(
          uid,
          "REFUND-" + requestId,
          amountKobo,
          {
            reason: "unsupported_provider",
          }
        );

        return res.status(400).json({
          status: false,
          error: "Unsupported provider",
        });
      }

    } catch (providerError) {

      console.error(
        "DATA PROVIDER EXCEPTION:",
        providerError
      );

      /*
       * Provider call threw an exception before
       * we received a usable response.
       *
       * Refund user.
       */
      await creditWalletIdempotent(
        uid,
        "REFUND-" + requestId,
        amountKobo,
        {
          reason: "provider_request_failed",
        }
      );

      return res.status(500).json({
        status: false,
        error: "Provider request failed",

        detail:
          providerError?.response?.data ||
          providerError?.message ||
          providerError,
      });
    }

    // ==================================================
    // 7. LOG NORMALIZED PROVIDER RESPONSE
    // ==================================================

    console.log(
      "NORMALIZED DATA PROVIDER RESPONSE:",
      JSON.stringify(
        providerResponse,
        null,
        2
      )
    );

    // ==================================================
    // 8. PROVIDER SUCCESS
    // ==================================================

    if (
      providerResponse &&
      providerResponse.status === "success"
    ) {

      // ==================================================
      // SAVE SUCCESS TRANSACTION
      // ==================================================

      await Transaction.create({

        userId: uid,

        phone,

        network: plan.network,

        provider: plan.provider,

        dataPlan: plan._id,

        amount: plan.sellingPrice,

        requestId,

        providerReference:
          providerResponse.reference ||
          requestId,

        status: "success",

        providerResponse:
          providerResponse.raw ||
          providerResponse,
      });

      // ==================================================
      // SUCCESS RESPONSE TO FLUTTER
      // ==================================================

      return res.status(200).json({

        status: true,

        message:
          providerResponse.message ||
          "Data purchase successful",

        requestId,

        transactionId: requestId,

        reference:
          providerResponse.reference ||
          requestId,
      });
    }

    // ==================================================
    // 9. PROVIDER PENDING
    // ==================================================

    if (
      providerResponse &&
      providerResponse.status === "pending"
    ) {

      /*
       * VERY IMPORTANT:
       *
       * Do NOT automatically refund here.
       *
       * The provider may have accepted the order
       * and may still be processing it.
       */

      await Transaction.create({

        userId: uid,

        phone,

        network: plan.network,

        provider: plan.provider,

        dataPlan: plan._id,

        amount: plan.sellingPrice,

        requestId,

        providerReference:
          providerResponse.reference ||
          requestId,

        status: "pending",

        providerResponse:
          providerResponse.raw ||
          providerResponse,
      });

      return res.status(200).json({

        status: true,

        pending: true,

        message:
          providerResponse.message ||
          "Data purchase is being processed",

        requestId,

        transactionId: requestId,

        reference:
          providerResponse.reference ||
          requestId,
      });
    }

    // ==================================================
    // 10. REAL PROVIDER FAILURE
    // ==================================================

    console.error(
      "DATA PROVIDER FAILED:",
      JSON.stringify(
        providerResponse,
        null,
        2
      )
    );

    await creditWalletIdempotent(
      uid,
      "REFUND-" + requestId,
      amountKobo,
      {
        reason: "data_purchase_failed",
        provider:
          plan.provider,
      }
    );

    return res.status(400).json({

      status: false,

      error:
        providerResponse?.error ||
        "Data purchase failed",

      detail:
        providerResponse?.raw ||
        providerResponse,
    });

  } catch (err) {

    console.error(
      "BUY DATA INTERNAL ERROR:",
      err
    );

    /*
     * Only refund if this transaction was actually
     * debited and we haven't already handled the refund.
     */
    if (walletDebited && uid && requestId) {

      try {

        await creditWalletIdempotent(
          uid,
          "REFUND-" + requestId,
          amountKobo,
          {
            reason:
              "buy_data_internal_error",
          }
        );

      } catch (refundError) {

        console.error(
          "REFUND ERROR:",
          refundError
        );
      }
    }

    return res.status(500).json({

      status: false,

      error:
        "Internal server error",
    });
  }
};
// ================== BUY RECHARGE CARD (E-PIN) ==================
exports.buyRechargeCard = async (req, res) => {
  try {
    const uid = req.auth?.uid;
    if (!uid) {
      return res.status(401).json({ error: "Unauthorized" });
    }

    const { network, value, quantity } = req.body;

    // ✅ Validate input
    if (!network || value == null || quantity == null) {
      return res.status(400).json({ error: "Missing required fields" });
    }

    const parsedValue = Number(value);
    const parsedQuantity = Number(quantity);

    if (isNaN(parsedValue) || isNaN(parsedQuantity)) {
      return res.status(400).json({
        error: "Invalid value or quantity",
      });
    }

    if (parsedQuantity < 1 || parsedQuantity > 20) {
      return res.status(400).json({
        error: "Quantity must be between 1 and 20",
      });
    }

    const requestId = generateRequestID();
    const totalAmount = parsedValue * parsedQuantity;
    const amountKobo = Math.round(totalAmount * 100);

    // 1️⃣ DEBIT WALLET
    const debitResult = await debitWallet(
      uid,
      requestId,
      amountKobo,
      { purpose: "buy_recharge_card", network, value: parsedValue, quantity: parsedQuantity }
    );

    if (!debitResult.success) {
      return res.status(400).json({
        error: "Insufficient wallet balance",
      });
    }

    // 2️⃣ MAP NETWORK (VERY IMPORTANT FIX)
    const mappedNetwork = rechargeCardNetworkMap[network.toUpperCase()];

    if (!mappedNetwork) {
      await creditWalletIdempotent(
        uid,
        "REFUND-" + requestId,
        amountKobo,
        { reason: "invalid_network_mapping" }
      );

      return res.status(400).json({
        error: "Invalid network for recharge card",
      });
    }
const allowedValues = [100, 200, 500, 1000];

if (!allowedValues.includes(parsedValue)) {
  return res.status(400).json({
    error: "Invalid recharge card value",
  });
}
    // 3️⃣ CALL PROVIDER (FIXED STRUCTURE)
    let providerResponse;

    try {
      providerResponse = await axios.get(
        "https://www.nellobytesystems.com/APIEPINV1.asp",
        {
          params: {
            UserID: process.env.CLUBKONNECT_USER_ID, 
            APIKey: process.env.CLUBKONNECT_API_KEY, 
            MobileNetwork: mappedNetwork, 
            Value: parsedValue,
            Quantity: parsedQuantity,
            RequestID: requestId,
          },
        }
      );
    } catch (err) {
      // 🔁 REFUND IF API FAILS
      await creditWalletIdempotent(
        uid,
        "REFUND-" + requestId,
        amountKobo,
        { reason: "recharge_provider_failed" }
      );

      return res.status(500).json({
        error: "Recharge provider failed",
        detail: err.response?.data || err.message,
      });
    }

if (!providerResponse || !providerResponse.data) {
  throw new Error("Invalid provider response");
}

// ✅ Extract response safely
const data = providerResponse?.data || {};

console.log("FULL RESPONSE:", providerResponse);
console.log("RAW DATA:", data);

// ✅ Normalize pins from different possible formats
const pins = Array.isArray(data.TXN_EPIN)
  ? data.TXN_EPIN
  : Array.isArray(data.txn_epin)
  ? data.txn_epin
  : Array.isArray(data.epins)
  ? data.epins
  : [];

// ❌ If no pins → treat as failure and refund
if (pins.length === 0) {
  await creditWalletIdempotent(
    uid,
    "REFUND-" + requestId,
    amountKobo,
    { reason: "recharge_failed" }
  );

  return res.status(400).json({
    error: "Recharge card generation failed",
    detail: data,
  });
}

// ✅ SAVE TRANSACTION (use normalized pins)
await Transaction.create({
  userId: uid,
  phone: "N/A", // ✅ FIX (since recharge card has no phone)
  network,
  amount: totalAmount,
  quantity: parsedQuantity,
  provider: "CLUBKONNECT",
  requestId,
  status: "success",
  pins: pins,
  providerResponse: data,
});
// ✅ SUCCESS RESPONSE
return res.status(200).json({
  success: true,
  message: "Recharge card generated successfully",
  requestId,
  pins: pins, // ✅ FIXED
});


  } catch (err) {
  console.error("Recharge card error FULL:", err);

  // 🔁 REFUND USER (VERY IMPORTANT)
  await creditWalletIdempotent(
    uid,
    "REFUND-" + requestId,
    amountKobo,
    { reason: "transaction_save_failed" }
  );

  return res.status(500).json({
    status: false,
    error: err.message,
  });
}};
exports.verifyTransaction = async (req, res) => {
  try {
    const uid = req.auth?.uid;
    if (!uid) {
      return res.status(401).json({ error: "Unauthorized" });
    }

    const { request_id } = req.params;

    const transaction = await Transaction.findOne({
      userId: uid,
      requestId: request_id,
    });

    if (!transaction) {
      return res.status(404).json({
        error: "Transaction not found",
      });
    }

    return res.json({
      status: true,
      transaction,
    });

  } catch (err) {
    console.error("Verify transaction error:", err);
    return res.status(500).json({
      error: "Internal server error",
    });
  }
}; 