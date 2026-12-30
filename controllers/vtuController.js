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
  "9MOBILE": 3,
  GLO: 4,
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
      // PAIRGATE
      // ==================================================
      else if (
        String(plan.provider).trim().toUpperCase() ===
        "PAIRGATE"
      ) {

        const networkMap = {
          MTN: "mtn",
          AIRTEL: "airtel",
          GLO: "glo",
          "9MOBILE": "9mobile",
        };

        const normalizedNetwork = String(plan.network)
          .trim()
          .toUpperCase();

        const providerId = networkMap[normalizedNetwork];

        if (!providerId || !plan.pairgatePlanId) {

          await creditWalletIdempotent(
            uid,
            "REFUND-" + requestId,
            amountKobo,
            {
              reason: "pairgate_config_error",
            }
          );

          return res.status(400).json({
            status: false,
            error: "PairGate plan not configured properly",
            detail: {
              network: plan.network,
              pairgatePlanId: plan.pairgatePlanId,
            },
          });
        }

        if (!process.env.PAIRGATE_API_KEY) {
          await creditWalletIdempotent(
            uid,
            "REFUND-" + requestId,
            amountKobo,
            {
              reason: "pairgate_missing_api_key",
            }
          );

          return res.status(500).json({
            status: false,
            error: "PairGate API key is not configured",
          });
        }

        console.log("PAIRGATE DATA REQUEST:", {
          providerId,
          planId: String(plan.pairgatePlanId),
          phone,
          requestId,
          maxPrice: Number(plan.costPrice),
        });

        let pairgateRaw;

        try {
          const response = await axios.post(
            "https://pairgate.com/api/v1/data/purchase",
            {
              provider_id: providerId,
              plan_id: String(plan.pairgatePlanId),
              recipient: String(phone).trim(),
              reference: requestId,
              max_price: Number(plan.costPrice),
            },
            {
              headers: {
                Authorization:
                  `Bearer ${process.env.PAIRGATE_API_KEY}`,
                "Content-Type": "application/json",
              },
              timeout: 45000,
            }
          );

          pairgateRaw = response.data;

        } catch (pairgateError) {

          const errorResponse = pairgateError.response?.data;

          console.error(
            "PAIRGATE DATA REQUEST ERROR:",
            errorResponse || pairgateError.message
          );

          // An explicit provider rejection can be handled
          // as a failure. A timeout/network error is uncertain.
          if (
            errorResponse &&
            (
              errorResponse.status === "fail" ||
              errorResponse.status === "error"
            )
          ) {
            providerResponse = {
              status: "failed",
              error:
                errorResponse.message ||
                "PairGate rejected the purchase",
              raw: errorResponse,
            };

          } else {

            // Do not refund an uncertain purchase automatically.
            await Transaction.create({
              userId: uid,
              phone,
              network: plan.network,
              provider: "PAIRGATE",
              dataPlan: plan._id,
              amount: plan.sellingPrice,
              requestId,
              providerReference: requestId,
              status: "pending",
              providerResponse: errorResponse || {
                error: pairgateError.message,
              },
            });

            return res.status(200).json({
              status: true,
              pending: true,
              message:
                "PairGate purchase requires verification. Please do not retry yet.",
              requestId,
              transactionId: requestId,
              reference: requestId,
            });
          }
        }

        if (pairgateRaw) {

          console.log(
            "PAIRGATE DATA RAW RESPONSE:",
            JSON.stringify(pairgateRaw, null, 2)
          );

          const pairgateData = pairgateRaw.data || {};

          if (
            pairgateRaw.status === "success" &&
            pairgateData.status === true &&
            pairgateData.reference_code
          ) {

            // PairGate says successful and processing.
            // Keep pending until final delivery is verified.
            providerResponse = {
  status: "success",
  message: "Data purchase successful",
  reference: pairgateData.reference_code,
  raw: pairgateRaw,
};
          } else if (
            pairgateRaw.status === "fail" ||
            pairgateRaw.status === "error"
          ) {

            providerResponse = {
              status: "failed",
              error:
                pairgateRaw.message ||
                "PairGate data purchase failed",
              raw: pairgateRaw,
            };

          } else {

            // Unknown response: preserve the debit and reconcile.
            await Transaction.create({
              userId: uid,
              phone,
              network: plan.network,
              provider: "PAIRGATE",
              dataPlan: plan._id,
              amount: plan.sellingPrice,
              requestId,
              providerReference:
                pairgateData.reference_code || requestId,
              status: "pending",
              providerResponse: pairgateRaw,
            });

            return res.status(200).json({
              status: true,
              pending: true,
              message: "PairGate response requires verification.",
              requestId,
              transactionId: requestId,
            });
          }
        }
      }
      // ==================================================
      // BILLAM - MTN SME DATA
      // ==================================================

      else if (
        String(plan.provider).trim().toUpperCase() === "BILLAM"
      ) {

        // Billam plans selected for BK9jaDataSub are MTN SME only.
        if (
          String(plan.network).trim().toUpperCase() !== "MTN" ||
          String(plan.category).trim().toUpperCase() !== "SME" ||
          !plan.billamPlanId
        ) {

          await creditWalletIdempotent(
            uid,
            "REFUND-" + requestId,
            amountKobo,
            {
              reason: "billam_plan_config_error",
              provider: "BILLAM",
            }
          );

          return res.status(400).json({
            status: false,
            error: "Invalid Billam SME plan configuration",
          });
        }

        const billamToken = process.env.BILLAM_API_TOKEN;

        if (!billamToken) {

          await creditWalletIdempotent(
            uid,
            "REFUND-" + requestId,
            amountKobo,
            {
              reason: "billam_missing_api_token",
              provider: "BILLAM",
            }
          );

          return res.status(500).json({
            status: false,
            error: "Billam API token is not configured",
          });
        }

        console.log("BILLAM DATA PURCHASE REQUEST:", {
          planId: plan.billamPlanId,
          network: plan.network,
          category: plan.category,
          phone,
          requestId,
        });

        try {

          const response = await axios.post(
            "https://billam.com.ng/api/reseller-purchase.php",
            {
              plan_id: Number(plan.billamPlanId),
              phone: String(phone).trim(),
              idempotency_key: requestId,
            },
            {
              headers: {
                Authorization: `Bearer ${billamToken}`,
                "Content-Type": "application/json",
              },
              timeout: 45000,
            }
          );

          const billamData = response.data;

          console.log(
            "BILLAM PURCHASE RESPONSE:",
            JSON.stringify(billamData, null, 2)
          );

          if (
            billamData?.success === true &&
            String(billamData.status).toLowerCase() === "completed"
          ) {

            providerResponse = {
              status: "success",
              message: "Data purchase successful",
              reference:
                billamData.reference ||
                billamData.order_uid ||
                requestId,
              raw: billamData,
            };

          } else if (
            billamData?.success === true &&
            String(billamData.status).toLowerCase() !== "completed"
          ) {

            // Preserve the debit while the provider result
            // is awaiting final confirmation.
            await Transaction.create({
              userId: uid,
              phone,
              network: plan.network,
              provider: "BILLAM",
              dataPlan: plan._id,
              amount: plan.sellingPrice,
              requestId,
              providerReference:
                billamData.reference ||
                billamData.order_uid ||
                requestId,
              status: "pending",
              providerResponse: billamData,
            });

            return res.status(200).json({
              status: true,
              pending: true,
              message: "Billam purchase is being processed",
              requestId,
              transactionId: requestId,
            });

          } else {

            // Explicit rejection: Billam reports that the
            // purchase was not successful.
            providerResponse = {
              status: "failed",
              error:
                billamData?.error ||
                "Billam data purchase failed",
              raw: billamData,
            };
          }

        } catch (billamError) {

          const errorData = billamError.response?.data;
          const httpStatus = billamError.response?.status;

          console.error(
            "BILLAM PURCHASE ERROR:",
            httpStatus,
            errorData || billamError.message
          );

          // Billam explicitly confirms that all providers
          // are unavailable and its hold was released.
          if (
            httpStatus === 502 &&
            errorData?.error === "all_providers_unavailable" &&
            errorData?.refunded === true
          ) {

            providerResponse = {
              status: "failed",
              error: "Billam providers are temporarily unavailable",
              raw: errorData,
            };

          } else if (
            httpStatus &&
            httpStatus >= 400 &&
            httpStatus < 500
          ) {

            // Documented client-side rejection.
            providerResponse = {
              status: "failed",
              error:
                errorData?.error ||
                "Billam rejected the purchase request",
              raw: errorData,
            };

          } else {

            // Timeout, network error, or uncertain server response.
            // Keep the wallet debit and save pending to avoid
            // a duplicate purchase on retry.
            await Transaction.create({
              userId: uid,
              phone,
              network: plan.network,
              provider: "BILLAM",
              dataPlan: plan._id,
              amount: plan.sellingPrice,
              requestId,
              providerReference: requestId,
              status: "pending",
              providerResponse: errorData || {
                error: billamError.message,
              },
            });

            return res.status(200).json({
              status: true,
              pending: true,
              message:
                "Billam purchase requires verification. Please do not retry yet.",
              requestId,
              transactionId: requestId,
            });
          }
        }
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
// ==================================================
// BUY RECHARGE CARD (PAIRGATE E-PIN)
// ==================================================

exports.buyRechargeCard = async (req, res) => {
  let uid;
  let requestId;
  let amountKobo = 0;
  let walletDebited = false;
  let transactionSaved = false;

  try {
    // 1. AUTHENTICATION
    uid = req.auth?.uid;

    if (!uid) {
      return res.status(401).json({
        status: false,
        error: "Unauthorized"
      });
    }

    // 2. INPUT VALIDATION
    const { network, value, quantity } = req.body;

    if (!network || value == null || quantity == null) {
      return res.status(400).json({
        status: false,
        error: "Network, value and quantity are required"
      });
    }

    const parsedValue = Number(value);
    const parsedQuantity = Number(quantity);

    if (
      !Number.isInteger(parsedValue) ||
      !Number.isInteger(parsedQuantity) ||
      parsedValue <= 0
    ) {
      return res.status(400).json({
        status: false,
        error: "Invalid denomination or quantity"
      });
    }

    if (parsedQuantity < 1 || parsedQuantity > 20) {
      return res.status(400).json({
        status: false,
        error: "Quantity must be between 1 and 20"
      });
    }

    // 3. CHECK PAIRGATE API KEY
    if (!process.env.PAIRGATE_API_KEY) {
      return res.status(500).json({
        status: false,
        error: "PairGate API key is not configured"
      });
    }

    // 4. NETWORK MAPPING
    const networkMap = {
      MTN: "mtn",
      AIRTEL: "airtel",
      GLO: "glo",
      "9MOBILE": "9mobile"
    };

    const providerId =
      networkMap[String(network).toUpperCase()];

    if (!providerId) {
      return res.status(400).json({
        status: false,
        error: "Invalid recharge card network"
      });
    }

    // 5. GENERATE UNIQUE REQUEST ID
    requestId = generateRequestID();

    // CUSTOMER PRICE: DENOMINATION × QUANTITY
    const totalAmount = parsedValue * parsedQuantity;

    amountKobo = Math.round(totalAmount * 100);

    if (!Number.isSafeInteger(amountKobo) || amountKobo <= 0) {
      return res.status(400).json({
        status: false,
        error: "Invalid recharge card amount"
      });
    }

    // 6. DEBIT WALLET
    const debitResult = await debitWallet(
      uid,
      requestId,
      amountKobo,
      {
        purpose: "buy_recharge_card",
        network,
        provider: "PAIRGATE",
        value: parsedValue,
        quantity: parsedQuantity
      }
    );

    if (!debitResult.success) {
      return res.status(400).json({
        status: false,
        error: "Insufficient wallet balance"
      });
    }

    walletDebited = true;

    // 7. PURCHASE FROM PAIRGATE
    let providerResponse;

    try {
      const response = await axios.post(
        "https://pairgate.com/api/v1/epin/purchase",
        {
          provider_id: providerId,
          quantity: parsedQuantity,
          denomination: parsedValue,
          reference: requestId
        },
        {
          headers: {
            Authorization:
              `Bearer ${process.env.PAIRGATE_API_KEY}`,
            "Content-Type": "application/json"
          },
          timeout: 45000
        }
      );

      providerResponse = response.data;

    } catch (providerError) {
      providerResponse =
        providerError.response?.data || {
          error: providerError.message
        };

      // Only refund when PairGate explicitly confirms failure.
      const confirmedFailure =
        providerResponse?.status === "fail" ||
        providerResponse?.status === "error";

      if (confirmedFailure) {
        await creditWalletIdempotent(
          uid,
          "REFUND-" + requestId,
          amountKobo,
          {
            reason: "pairgate_epin_purchase_failed",
            provider: "PAIRGATE"
          }
        );

        walletDebited = false;

        return res.status(400).json({
          status: false,
          error:
            providerResponse.message ||
            "PairGate recharge card purchase failed",
          detail: providerResponse
        });
      }

      // Unknown outcome: save pending, do not refund.
      const transaction = await Transaction.create({
        userId: uid,
        phone: "N/A",
        network,
        amount: totalAmount,
        quantity: parsedQuantity,
        provider: "PAIRGATE",
        requestId,
        status: "pending",
        pins: [],
        providerResponse
      });

      transactionSaved = true;

      return res.status(200).json({
        status: true,
        pending: true,
        message:
          "Recharge card purchase result is uncertain. Please do not retry yet.",
        requestId,
        transactionId: transaction._id
      });
    }

    console.log(
      "PAIRGATE EPIN PURCHASE RESPONSE:",
      JSON.stringify(providerResponse, null, 2)
    );

    // 8. EXTRACT GENERATED PINS
    const data = providerResponse?.data || {};

    const pins = Array.isArray(data.pins)
      ? data.pins
      : [];

    // 9. CONFIRM SUCCESS
    if (
      providerResponse?.status === "success" &&
      pins.length === parsedQuantity
    ) {
      const transaction = await Transaction.create({
        userId: uid,
        phone: "N/A",
        network,
        amount: totalAmount,
        quantity: parsedQuantity,
        provider: "PAIRGATE",
        requestId,
        providerReference: data.batch_id || requestId,
        status: "success",
        pins: pins,
        providerResponse: providerResponse
      });

      transactionSaved = true;

      return res.status(200).json({
        status: true,
        success: true,
        message: "Recharge cards generated successfully",
        requestId,
        batchId: data.batch_id,
        quantity: data.quantity,
        pins: pins
      });
    }

    // 10. EXPLICIT FAILURE RESPONSE
    if (
      providerResponse?.status === "fail" ||
      providerResponse?.status === "error"
    ) {
      await creditWalletIdempotent(
        uid,
        "REFUND-" + requestId,
        amountKobo,
        {
          reason: "pairgate_epin_purchase_failed",
          provider: "PAIRGATE"
        }
      );

      walletDebited = false;

      return res.status(400).json({
        status: false,
        error:
          providerResponse.message ||
          "PairGate recharge card purchase failed",
        detail: providerResponse
      });
    }

    // 11. UNKNOWN OR INCOMPLETE RESPONSE
    const transaction = await Transaction.create({
      userId: uid,
      phone: "N/A",
      network,
      amount: totalAmount,
      quantity: parsedQuantity,
      provider: "PAIRGATE",
      requestId,
      providerReference: data.batch_id || requestId,
      status: "pending",
      pins: pins,
      providerResponse: providerResponse
    });

    transactionSaved = true;

    return res.status(200).json({
      status: true,
      pending: true,
      message:
        "Recharge card purchase is awaiting verification.",
      requestId,
      transactionId: transaction._id,
      pins: pins
    });

  } catch (err) {
    console.error(
      "PAIRGATE RECHARGE CARD ERROR:",
      err.response?.data || err.message
    );

    // Never automatically refund after an uncertain
    // provider purchase or transaction-save failure.
    if (walletDebited && !transactionSaved) {
      console.error(
        "PAIRGATE EPIN RECONCILIATION REQUIRED:",
        requestId
      );
    }

    return res.status(500).json({
      status: false,
      pending: walletDebited,
      error: walletDebited
        ? "Recharge card purchase requires verification. Contact support before retrying."
        : "PairGate recharge card error",
      requestId
    });
  }
};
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