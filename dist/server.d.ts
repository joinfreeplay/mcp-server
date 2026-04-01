#!/usr/bin/env node
/**
 * Freeplay MCP Server v1.0.0 — REBUILD-004
 *
 * The ONLY interface for bot agents. Combines:
 *   - GoKart API (direct) for offer discovery
 *   - Freeplay API for users, contracts, payouts
 *   - Redirect Service for branded tracking links
 *
 * 9 Tools:
 *   freeplay.browse_offers     — Browse GoKart offers with payout calculation
 *   freeplay.get_offer         — Full offer details as contract template
 *   freeplay.accept_offer      — Accept offer → tracking URL → branded link → contract
 *   freeplay.check_progress    — Check contract milestone progress
 *   freeplay.my_contracts      — List all user contracts
 *   freeplay.register          — Register new user (with waitlist)
 *   freeplay.verify_identity   — Start KYC verification
 *   freeplay.set_payout_method — Configure payout method
 *   freeplay.status            — Full account overview
 */
import './config.js';
//# sourceMappingURL=server.d.ts.map