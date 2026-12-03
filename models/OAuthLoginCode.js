const mongoose = require('mongoose');

// OAuth codes are short-lived and can only be exchanged once.
const oauthLoginCodeSchema = new mongoose.Schema({
  codeHash: { type: String, required: true, unique: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  expiresAt: { type: Date, required: true, index: { expires: 0 } },
}, { timestamps: true });

module.exports = mongoose.models.OAuthLoginCode || mongoose.model('OAuthLoginCode', oauthLoginCodeSchema); 
