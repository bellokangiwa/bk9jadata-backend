
const express = require("express");
const router = express.Router();

const vtu = require("../controllers/vtuController");
const verifyFirebaseToken = require("../middleware/authFirebase");

// GET AVAILABLE AIRTIME SERVICES
router.get("/airtime-services", vtu.getAirtimeServices);

// BUY AIRTIME
router.post("/buy-airtime", verifyFirebaseToken, vtu.buyAirtime);

// BUY DATA
router.post("/buy-data", verifyFirebaseToken, vtu.buyData);

// CHECK TRANSACTION STATUS
router.get("/verify/:request_id", verifyFirebaseToken, vtu.verifyTransaction);

// BUY RECHARGE CARD
router.post(
  "/print-recharge",
  verifyFirebaseToken,
  vtu.buyRechargeCard
);

// PAIRGATE BUY DATA
router.post(
  "/pairgate/buy-data",
  verifyFirebaseToken,
  vtu.buyPairGateData
);

// PAIRGATE CHECK TRANSACTION
router.get(
  "/pairgate/transaction/:request_id",
  verifyFirebaseToken,
  vtu.checkPairGateTransaction
);

module.exports = router;
