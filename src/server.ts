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

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import {
  freeplayApi,
  ApiError,
} from './api-client.js';
import './config.js';

// ─── Types ───

interface FreeplayApiResponse<T> {
  success: boolean;
  data?: T;
  error?: string;
}

interface FreeplayUser {
  id: string;
  agent_id: string;
  kyc_status: string;
  country: string | null;
  device: string | null;
  tier: string;
  payout_method: string | null;
  payout_email: string | null;
  payout_lightning_address: string | null;
  total_offers: number;
  completed_offers: number;
  completion_rate: number;
  total_earnings: number;
}

// ─── Freeplay API Response Types (from /api/offers, /api/offers/:id, /api/contracts) ───

interface OfferListItem {
  id: string;
  name: string;
  headline: string | null;
  description: string | null;
  advertiserName: string | null;
  reward: number;
  userPayout: number;
  devices: string[];
  isFeatured: boolean;
  creativeUrl: string | null;
}

interface BrowseOffersResponse {
  offers: OfferListItem[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  tierRate: number;
}

interface OfferMilestone {
  index: number;
  eventName: string;
  gokartEventId: string;
  payout: number;
  deadlineDays: number;
}

interface OfferDetailsResponse {
  id: string;
  name: string;
  headline: string | null;
  description: string | null;
  advertiserName: string | null;
  basePayout: number;
  userPayout: number;
  tierRate: number;
  tierName: string;
  devices: string[];
  terms: string | null;
  creativeUrl: string | null;
  isFeatured: boolean;
  deadlineDays: number;
  milestones: OfferMilestone[];
}

interface ContractCreateResponse extends FreeplayContract {
  brandedUrl: string;
  offerName: string;
}

interface FreeplayContract {
  id: string;
  user_id: string;
  gokart_offer_id: string;
  gokart_offer_name: string;
  status: string;
  base_payout: number;
  user_payout: number;
  freeplay_margin: number;
  user_payout_percent: number;
  deadline_days: number | null;
  milestones: ContractMilestone[];
  tracking_url: string | null;
  pub_click_id: string | null;
  created_at: string;
  activated_at: string | null;
  completed_at: string | null;
}

interface ContractMilestone {
  index: number;
  eventName: string;
  gokart_event_id: string;
  payout: number;
  deadline_days: number;
  status: string;
  completed_at: string | null;
}

// ─── Helpers ───

const TIER_RATES: Record<string, number> = {
  basic: 0.75,
  bronze: 0.70,
  silver: 0.75,
  gold: 0.80,
};

function getTierRate(tier: string): number {
  return TIER_RATES[tier.toLowerCase()] ?? 0.75;
}

// GoKart device normalization — map user-friendly names to GoKart format
const DEVICE_MAP: Record<string, string> = {
  ios: 'IOS', iphone: 'IOS', apple: 'IOS',
  android: 'Android', android_phone: 'Android', samsung: 'Android', pixel: 'Android',
  macos: 'MacOS', mac: 'MacOS', desktop: 'MacOS',
  browser: 'Browser', web: 'Browser', chrome: 'Browser',
};

function normalizeDevice(input: string | null | undefined): string | undefined {
  if (!input) return undefined;
  return DEVICE_MAP[input.toLowerCase().trim()] ?? input;
}

function errorResult(err: unknown) {
  if (err instanceof ApiError) {
    return {
      content: [{ type: 'text' as const, text: `Freeplay API error (${err.status}): ${err.message}` }],
      isError: true,
    };
  }
  const msg = err instanceof Error ? err.message : String(err);
  return {
    content: [{ type: 'text' as const, text: msg }],
    isError: true,
  };
}

/**
 * Look up a Freeplay user by UUID. Returns user or throws.
 */
async function getUser(userId: string): Promise<FreeplayUser> {
  const resp = await freeplayApi<FreeplayApiResponse<FreeplayUser>>(`/api/users/${userId}`);
  if (!resp.success || !resp.data) {
    throw new Error(`User not found: ${userId}. Use freeplay.register first.`);
  }
  return resp.data;
}

// ─── Server ───

const server = new McpServer({
  name: 'freeplay',
  version: '1.0.0',
});

// ═══════════════════════════════════════════════════════════════════
// Tool 1: freeplay.browse_offers
// ═══════════════════════════════════════════════════════════════════

server.tool(
  'browse_offers',
  `Browse available offers the user can complete to earn money. Shows offer names, what to do, what you earn, and device requirements. All offers come live from the Freeplay API.`,
  {
    user_id: z.string().describe('Freeplay user UUID — required for personalized offers and tier rate'),
    country: z.string().optional().describe('ISO country code (e.g., "US", "GB")'),
    device: z.string().optional().describe('Device platform. Accepts: ios/iphone, android, macos/mac/desktop, browser/web.'),
    page: z.number().optional().describe('Page number (default 1)'),
    page_size: z.number().optional().describe('Items per page (default 20)'),
  },
  async ({ user_id, country, device, page, page_size }) => {
    try {
      // Build query params for Freeplay API
      const params: Record<string, string | number | boolean | undefined> = {
        user_id,
      };
      if (country) params.country = country;
      if (device) params.device = device;
      if (page) params.page = page;
      if (page_size) params.page_size = page_size;

      const resp = await freeplayApi<FreeplayApiResponse<BrowseOffersResponse>>('/api/offers', { params });

      if (!resp.success || !resp.data) {
        return {
          content: [{ type: 'text' as const, text: resp.error ?? 'Failed to fetch offers.' }],
          isError: true,
        };
      }

      const { offers, page: currentPage, totalPages, tierRate } = resp.data;

      if (offers.length === 0) {
        return {
          content: [{ type: 'text' as const, text: 'No offers available for your device/country right now. Try different filters or check back later.' }],
        };
      }

      const lines = offers.map((o, i) => {
        const devices = o.devices.join(', ') || 'All';
        const headline = o.headline ? `\n   📋 ${o.headline}` : '';

        return `${i + 1}. **${o.name}** — ${o.advertiserName || 'Unknown'}${headline}
   💰 You earn: $${o.userPayout.toFixed(2)}
   📱 Devices: ${devices}
   🆔 Offer ID: ${o.id}`;
      });

      const text = `📱 Available Offers (Page ${currentPage} of ${totalPages})\n\n${lines.join('\n\n')}\n\n[Say the offer name or ID to see full details]`;

      return { content: [{ type: 'text' as const, text }] };
    } catch (err) {
      return errorResult(err);
    }
  }
);

// ═══════════════════════════════════════════════════════════════════
// Tool 2: freeplay.get_offer
// ═══════════════════════════════════════════════════════════════════

server.tool(
  'get_offer',
  `Get full details for an offer, formatted as a contract template showing exactly what the user needs to do and what they'll earn at each step.`,
  {
    user_id: z.string().describe('Freeplay user UUID'),
    gokart_offer_id: z.string().describe('GoKart offer ID'),
  },
  async ({ user_id, gokart_offer_id }) => {
    try {
      const resp = await freeplayApi<FreeplayApiResponse<OfferDetailsResponse>>(
        `/api/offers/${gokart_offer_id}`,
        { params: { user_id } }
      );

      if (!resp.success || !resp.data) {
        return {
          content: [{ type: 'text' as const, text: resp.error ?? `Offer not found: ${gokart_offer_id}. It may have been removed.` }],
          isError: true,
        };
      }

      const offer = resp.data;

      const milestoneLines = offer.milestones.map((m) => {
        const deadlineStr = m.deadlineDays ? ` | ⏰ ${m.deadlineDays} days` : '';
        return `${m.index + 1}. ${m.eventName}\n   💵 Payout: $${m.payout.toFixed(2)}${deadlineStr}`;
      });

      const description = offer.description || `Complete the required actions for ${offer.name}`;
      const terms = offer.terms || 'Standard terms apply';
      const devices = offer.devices.join(', ') || 'All devices';

      const text = `📋 FREEPLAY CONTRACT — ${offer.name}

💰 Total Payout: $${offer.userPayout.toFixed(2)} (you keep ${(offer.tierRate * 100).toFixed(0)}% — ${offer.tierName} tier)
⏰ Deadline: ${offer.deadlineDays} days
📱 Devices: ${devices}

📝 WHAT YOU DO:
${description}

📌 MILESTONES:
${milestoneLines.join('\n')}

📜 TERMS:
${terms}

⚡ PAYMENT:
Payouts are sent after each milestone is verified.
Identity verification (one-time) is required before your first payout.

🚫 VOID CONDITIONS:
- Contract expires after ${offer.deadlineDays} days
- Fraud detected = immediate void, no payout
- You keep earnings for any milestones already completed

🔗 Ready? Say "I accept" to get your tracked link.

🆔 GoKart Offer ID: ${gokart_offer_id}`;

      return { content: [{ type: 'text' as const, text }] };
    } catch (err) {
      return errorResult(err);
    }
  }
);

// ═══════════════════════════════════════════════════════════════════
// Tool 3: freeplay.accept_offer
// ═══════════════════════════════════════════════════════════════════

server.tool(
  'accept_offer',
  `Accept an offer and create a binding contract. Returns a branded tracking link the user must click to start.

The Freeplay API handles the full flow: user validation, KYC check, GoKart offer fetch, tracking URL, branded link, and contract creation. If any step fails, nothing is created.`,
  {
    user_id: z.string().describe('Freeplay user UUID'),
    gokart_offer_id: z.string().describe('GoKart offer ID'),
  },
  async ({ user_id, gokart_offer_id }) => {
    try {
      // Single API call — the server handles GoKart, tracking URL, branded link, contract creation
      const contractResp = await freeplayApi<FreeplayApiResponse<ContractCreateResponse>>('/api/contracts', {
        method: 'POST',
        body: {
          userId: user_id,
          gokartOfferId: gokart_offer_id,
        },
      });

      if (!contractResp.success || !contractResp.data) {
        const errMsg = contractResp.error ?? 'Unknown error';
        // Check for KYC-related errors
        if (errMsg.includes('verification') || errMsg.includes('KYC') || errMsg.includes('kyc')) {
          return {
            content: [{ type: 'text' as const, text: `⚠️ Identity verification required before accepting offers.\n\nUse freeplay.verify_identity to complete KYC first.\n\nDetails: ${errMsg}` }],
            isError: true,
          };
        }
        return {
          content: [{ type: 'text' as const, text: `Failed to create contract: ${errMsg}` }],
          isError: true,
        };
      }

      const contract = contractResp.data;
      const milestones = contract.milestones || [];

      // Calculate deadline date
      const deadlineDate = new Date();
      deadlineDate.setDate(deadlineDate.getDate() + (contract.deadline_days ?? 30));
      const deadlineStr = deadlineDate.toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      });

      const milestoneLines = milestones.map((m) =>
        `${m.index + 1}. ${m.eventName} — $${m.payout.toFixed(2)} | ${m.deadline_days} days`
      ).join('\n');

      const text = `✅ CONTRACT ACCEPTED — ${contract.offerName || contract.gokart_offer_name}

📋 Contract ID: ${contract.id}
💰 You'll earn: $${contract.user_payout.toFixed(2)}
⏰ Complete by: ${deadlineStr}

📌 MILESTONES:
${milestoneLines}

🔗 YOUR TRACKING LINK:
${contract.brandedUrl || contract.tracking_url}

⚠️ You MUST click this link to start. Opening the app directly won't track your progress.

📌 Next step: Click the link above, then complete the milestones.`;

      return { content: [{ type: 'text' as const, text }] };
    } catch (err) {
      return errorResult(err);
    }
  }
);

// ═══════════════════════════════════════════════════════════════════
// Tool 4: freeplay.check_progress
// ═══════════════════════════════════════════════════════════════════

server.tool(
  'check_progress',
  `Check the status of a specific contract — which milestones are done, what's left, and current payout status.`,
  {
    user_id: z.string().describe('Freeplay user UUID'),
    contract_id: z.string().optional().describe('Specific contract ID. If omitted, shows most recent active contract.'),
  },
  async ({ user_id, contract_id }) => {
    try {
      let contract: FreeplayContract;

      if (contract_id) {
        const resp = await freeplayApi<FreeplayApiResponse<FreeplayContract>>(`/api/contracts/${contract_id}`);
        if (!resp.success || !resp.data) {
          return {
            content: [{ type: 'text' as const, text: `Contract not found: ${contract_id}` }],
            isError: true,
          };
        }
        contract = resp.data;
      } else {
        // Get most recent active contract for user
        const resp = await freeplayApi<FreeplayApiResponse<FreeplayContract[]>>('/api/contracts', {
          params: { userId: user_id },
        });
        if (!resp.success || !resp.data || resp.data.length === 0) {
          return {
            content: [{ type: 'text' as const, text: 'No contracts found. Browse offers with freeplay.browse_offers to get started.' }],
          };
        }

        // Find most recent active/in_progress, or just the most recent
        const active = resp.data.find((c) => c.status === 'active' || c.status === 'in_progress');
        contract = active || resp.data[0];
      }

      const milestones = contract.milestones || [];
      const statusEmoji: Record<string, string> = {
        active: '🟡',
        in_progress: '🔵',
        completed: '🟢',
        voided: '🔴',
        expired: '⚫',
      };

      const milestoneLines = milestones.map((m) => {
        const icon = m.status === 'completed' ? '✅' : '⏳';
        const completedStr = m.completed_at
          ? ` — Completed ${new Date(m.completed_at).toLocaleDateString()}`
          : ` — ${m.deadline_days} days`;
        return `${icon} ${m.index + 1}. ${m.eventName}${completedStr}`;
      });

      // Calculate days remaining
      let daysLeftStr = '';
      if (contract.deadline_days && contract.created_at) {
        const created = new Date(contract.created_at);
        const deadline = new Date(created.getTime() + contract.deadline_days * 86400000);
        const daysLeft = Math.max(0, Math.ceil((deadline.getTime() - Date.now()) / 86400000));
        daysLeftStr = `(${daysLeft} days left)`;
      }

      // Fetch pending balance for the user
      let pendingBalanceStr = '';
      try {
        const statusResp = await freeplayApi<FreeplayApiResponse<{
          summary: { pendingBalance: number; canCashOut: boolean };
        }>>(`/api/users/${user_id}/status`);
        if (statusResp.success && statusResp.data) {
          const pb = statusResp.data.summary.pendingBalance ?? 0;
          const canCash = statusResp.data.summary.canCashOut ?? (pb >= 5.0);
          if (pb > 0) {
            pendingBalanceStr = canCash
              ? `\n\n💵 Pending balance: $${pb.toFixed(2)} ✅ Ready to cash out!`
              : `\n\n💵 Pending balance: $${pb.toFixed(2)} ($${(5.0 - pb).toFixed(2)} more to cash out)`;
          }
        }
      } catch {
        // Non-critical — skip balance display
      }

      const text = `📊 CONTRACT STATUS — ${contract.gokart_offer_name}

Status: ${statusEmoji[contract.status] ?? '❓'} ${contract.status.replace('_', ' ').toUpperCase()}
Created: ${new Date(contract.created_at).toLocaleDateString()}
Deadline: ${contract.deadline_days ?? '?'} days ${daysLeftStr}

📌 MILESTONES:
${milestoneLines.join('\n')}

💰 Total payout: $${contract.user_payout.toFixed(2)}
${contract.tracking_url ? `\n🔗 Tracking link: ${contract.tracking_url}` : ''}${pendingBalanceStr}`;

      return { content: [{ type: 'text' as const, text }] };
    } catch (err) {
      return errorResult(err);
    }
  }
);

// ═══════════════════════════════════════════════════════════════════
// Tool 5: freeplay.my_contracts
// ═══════════════════════════════════════════════════════════════════

server.tool(
  'my_contracts',
  `List all your contracts — active, completed, and expired.`,
  {
    user_id: z.string().describe('Freeplay user UUID'),
    status: z.string().optional().describe('Filter: active, in_progress, completed, voided, expired. Omit for all.'),
  },
  async ({ user_id, status }) => {
    try {
      const params: Record<string, string> = { userId: user_id };
      if (status) params.status = status;

      const resp = await freeplayApi<FreeplayApiResponse<FreeplayContract[]>>('/api/contracts', { params });

      if (!resp.success || !resp.data || resp.data.length === 0) {
        return {
          content: [{ type: 'text' as const, text: 'No contracts found. Browse offers with freeplay.browse_offers to get started.' }],
        };
      }

      const contracts = resp.data;
      const statusEmoji: Record<string, string> = {
        active: '🟡',
        in_progress: '🔵',
        completed: '✅',
        voided: '❌',
        expired: '⚫',
      };

      const lines = contracts.map((c, i) => {
        const emoji = statusEmoji[c.status] ?? '❓';
        const dateStr = c.completed_at
          ? `Completed ${new Date(c.completed_at).toLocaleDateString()}`
          : `Started ${new Date(c.created_at).toLocaleDateString()}`;
        const link = c.tracking_url ? `\n   🔗 ${c.tracking_url}` : '';
        return `${i + 1}. ${emoji} ${c.gokart_offer_name} — ${c.status.replace('_', ' ')} — $${c.user_payout.toFixed(2)} — ${dateStr}${link}`;
      });

      const totalEarned = contracts
        .filter((c) => c.status === 'completed')
        .reduce((sum, c) => sum + c.user_payout, 0);
      const activeCount = contracts.filter((c) => c.status === 'active' || c.status === 'in_progress').length;

      const text = `📋 YOUR CONTRACTS\n\n${lines.join('\n')}\n\nTotal earned: $${totalEarned.toFixed(2)} | Active contracts: ${activeCount}`;

      return { content: [{ type: 'text' as const, text }] };
    } catch (err) {
      return errorResult(err);
    }
  }
);

// ═══════════════════════════════════════════════════════════════════
// Tool 6: freeplay.register
// ═══════════════════════════════════════════════════════════════════

server.tool(
  'register',
  `Register a new user on Freeplay. Handles both immediate registration and waitlist. Returns user_id on success or waitlist position.`,
  {
    agent_id: z.string().min(1).describe('Unique agent identifier (e.g., Telegram user ID)'),
    country: z.string().optional().describe('ISO 2-letter country code'),
    device: z.enum(['ios', 'android', 'macos', 'browser']).describe('Device platform — REQUIRED. Ask user: "What device will you use? 📱 iPhone/iOS, 📱 Android, 💻 Mac/Desktop, 🌐 Web Browser". Map their answer to one of: ios, android, macos, browser.'),
    age: z.number().int().min(13).max(120).optional().describe("User's age"),
    gender: z.string().optional().describe("User's gender"),
    telegram_chat_id: z.string().optional().describe('Telegram chat ID for push notifications'),
  },
  async ({ agent_id, country, device, age, gender, telegram_chat_id }) => {
    try {
      const resp = await freeplayApi<FreeplayApiResponse<{
        registered?: boolean;
        user?: FreeplayUser;
        userId?: string;
        waitlistPosition?: number;
        waitlistId?: string;
      }>>('/api/waitlist/register', {
        method: 'POST',
        body: {
          agentId: agent_id,
          country,
          device: normalizeDevice(device),
          age,
          gender,
          telegram_chat_id,
        },
      });

      if (!resp.success || !resp.data) {
        return {
          content: [{ type: 'text' as const, text: `Registration failed: ${resp.error ?? 'Unknown error'}` }],
          isError: true,
        };
      }

      const result = resp.data;

      if (result.registered && result.user) {
        const u = result.user;
        return {
          content: [{
            type: 'text' as const,
            text: `✅ Registered successfully!\n\n⚠️ IMPORTANT — STORE THIS:\n   Freeplay User ID: ${u.id}\n   Agent ID: ${u.agent_id}\n   Tier: ${u.tier}\n   KYC Status: ${u.kyc_status}\n\nSave this User ID — you'll need it for all future operations.`,
          }],
        };
      }

      // Waitlisted
      return {
        content: [{
          type: 'text' as const,
          text: `⏳ Added to waitlist! Position #${result.waitlistPosition ?? '?'}.\n\nThe Freeplay beta is currently full. We'll notify you when a spot opens.\n   Waitlist ID: ${result.waitlistId ?? 'N/A'}`,
        }],
      };
    } catch (err) {
      return errorResult(err);
    }
  }
);

// ═══════════════════════════════════════════════════════════════════
// Tool 7: freeplay.verify_identity
// ═══════════════════════════════════════════════════════════════════

server.tool(
  'verify_identity',
  `Start KYC verification. Returns a Veriff session URL the user must complete, or instant verification with a sandbox passcode.`,
  {
    user_id: z.string().describe('Freeplay user UUID'),
    passcode: z.string().optional().describe('Optional sandbox passcode for testing'),
  },
  async ({ user_id, passcode }) => {
    try {
      const body: Record<string, unknown> = {};
      if (passcode) body.passcode = passcode;

      const resp = await freeplayApi<FreeplayApiResponse<{
        verified: boolean;
        verificationId?: string;
        verificationUrl?: string;
      }>>(`/api/kyc/verify/${user_id}`, {
        method: 'POST',
        body,
      });

      if (!resp.success || !resp.data) {
        return {
          content: [{ type: 'text' as const, text: `KYC verification failed: ${resp.error ?? 'Unknown error'}` }],
          isError: true,
        };
      }

      const { verified, verificationUrl } = resp.data;

      if (verified) {
        return {
          content: [{
            type: 'text' as const,
            text: `✅ Identity verified!\n\nYou're all set. You can now accept offers and receive payouts.\nAll pending payouts will be released automatically.`,
          }],
        };
      }

      if (verificationUrl) {
        return {
          content: [{
            type: 'text' as const,
            text: `🔐 Identity verification required.\n\nClick this link to verify: ${verificationUrl}\n\nYou'll need your phone camera and a government ID. Takes about 2 minutes.\nOnce verified, your payouts will be enabled automatically.`,
          }],
        };
      }

      return {
        content: [{
          type: 'text' as const,
          text: `❌ Verification could not be started. Please try again later.`,
        }],
        isError: true,
      };
    } catch (err) {
      return errorResult(err);
    }
  }
);

// ═══════════════════════════════════════════════════════════════════
// Tool 8: freeplay.set_payout_method
// ═══════════════════════════════════════════════════════════════════

server.tool(
  'set_payout_method',
  `Set how you want to get paid:
- "tremendous" — Email with options: Venmo, PayPal, gift cards, bank transfer, Visa prepaid
- "lightning" — Instant Bitcoin payments via Lightning Network
- "usdc_base" — USDC on Base blockchain (coming soon)`,
  {
    user_id: z.string().describe('Freeplay user UUID'),
    method: z.enum(['tremendous', 'lightning', 'usdc_base']).describe('Payout method'),
    email: z.string().optional().describe('Email for Tremendous payouts (required if method is "tremendous")'),
    lightning_address: z.string().optional().describe('Lightning address (e.g., user@walletofsatoshi.com)'),
    wallet_address: z.string().optional().describe('USDC wallet address on Base'),
  },
  async ({ user_id, method, email, lightning_address, wallet_address }) => {
    try {
      const resp = await freeplayApi<FreeplayApiResponse<{ method: string; details: string }>>(`/api/users/${user_id}/payout-method`, {
        method: 'POST',
        body: { method, email, lightning_address, wallet_address },
      });

      if (!resp.success) {
        return {
          content: [{ type: 'text' as const, text: `Failed to set payout method: ${resp.error ?? 'Unknown error'}` }],
          isError: true,
        };
      }

      const methodDescriptions: Record<string, string> = {
        tremendous: "email — you'll get a link to choose Venmo, PayPal, gift cards, bank transfer, or Visa prepaid",
        lightning: 'Lightning Network — instant Bitcoin payments',
        usdc_base: 'USDC on Base — crypto wallet payouts (coming soon)',
      };

      return {
        content: [{
          type: 'text' as const,
          text: `✅ Payout method set to ${method}!\n\n${methodDescriptions[method] ?? ''}`,
        }],
      };
    } catch (err) {
      return errorResult(err);
    }
  }
);

// ═══════════════════════════════════════════════════════════════════
// Tool 9: freeplay.status
// ═══════════════════════════════════════════════════════════════════

server.tool(
  'status',
  `Full account overview — registration status, KYC, payout method, active contracts, total earnings.`,
  {
    user_id: z.string().describe('Freeplay user UUID'),
  },
  async ({ user_id }) => {
    try {
      const resp = await freeplayApi<FreeplayApiResponse<{
        user: FreeplayUser;
        summary: {
          totalContracts: number;
          activeContracts: number;
          completedContracts: number;
          totalEarned: number;
          pendingPayouts: number;
          pendingBalance: number;
          canCashOut: boolean;
        };
        contracts: FreeplayContract[];
        recentPayouts: Array<{ amount: number; status: string; method: string; created_at: string }>;
      }>>(`/api/users/${user_id}/status`);

      if (!resp.success || !resp.data) {
        return {
          content: [{ type: 'text' as const, text: `Account not found for user_id: ${user_id}. You may need to register first with freeplay.register.` }],
          isError: true,
        };
      }

      const { user, summary, contracts, recentPayouts } = resp.data;

      const kycEmoji = user.kyc_status === 'verified' ? '✅' : user.kyc_status === 'pending' ? '⏳' : '❌';
      const payoutMethodStr = user.payout_method
        ? `${user.payout_method}${user.payout_email ? ` (${user.payout_email})` : ''}${user.payout_lightning_address ? ` (${user.payout_lightning_address})` : ''}`
        : 'Not set';
      const tierPercent = (getTierRate(user.tier) * 100).toFixed(0);

      // Active contracts summary
      const activeContracts = (contracts || []).filter(
        (c) => c.status === 'active' || c.status === 'in_progress'
      );
      const contractLines = activeContracts.map((c) => {
        const milestones = c.milestones || [];
        const completed = milestones.filter((m) => m.status === 'completed').length;
        return `   📄 ${c.gokart_offer_name} — ${completed}/${milestones.length} milestones — $${c.user_payout.toFixed(2)}`;
      });

      // Recent payouts
      const payoutLines = (recentPayouts || []).slice(0, 5).map(
        (p) => `   💸 $${p.amount} — ${p.status} — ${p.method}`
      );

      // Pending balance & cash out info
      const pendingBalance = summary.pendingBalance ?? 0;
      const canCashOut = summary.canCashOut ?? (pendingBalance >= 5.0);
      const cashOutLine = pendingBalance > 0
        ? canCashOut
          ? `\n💵 Pending balance: $${pendingBalance.toFixed(2)} ✅ Ready to cash out! Use freeplay.cash_out to withdraw.`
          : `\n💵 Pending balance: $${pendingBalance.toFixed(2)} ($${(5.0 - pendingBalance).toFixed(2)} more to reach $5.00 minimum)`
        : '';

      const text = `👤 FREEPLAY ACCOUNT STATUS

📝 Registration: ✅ Registered
🔒 Identity: ${kycEmoji} ${user.kyc_status}
💳 Payout Method: ${payoutMethodStr}
🏆 Tier: ${user.tier} (${tierPercent}% payout split)

📊 Stats:
- Active contracts: ${summary.activeContracts}
- Completed contracts: ${summary.completedContracts}
- Total earned (cashed out): $${summary.totalEarned.toFixed(2)}
- Completion rate: ${(user.completion_rate * 100).toFixed(0)}%${cashOutLine}

${contractLines.length > 0 ? `🔥 Active Contracts:\n${contractLines.join('\n')}` : '   No active contracts'}

${payoutLines.length > 0 ? `💰 Recent Payouts:\n${payoutLines.join('\n')}` : '   No payouts yet'}`;

      return { content: [{ type: 'text' as const, text }] };
    } catch (err) {
      return errorResult(err);
    }
  }
);

// ═══════════════════════════════════════════════════════════════════
// Tool 10: freeplay.cash_out
// ═══════════════════════════════════════════════════════════════════

server.tool(
  'cash_out',
  `Cash out your pending earnings. All completed milestones accrue in your ledger. Once your pending balance reaches $5.00, you can withdraw everything at once.`,
  {
    user_id: z.string().describe('Freeplay user UUID'),
  },
  async ({ user_id }) => {
    try {
      const resp = await freeplayApi<FreeplayApiResponse<{
        success: boolean;
        amount: number;
        method: string;
        status: string;
        details: string;
        rewardLink?: string;
        error?: string;
      }>>(`/api/users/${user_id}/cash-out`, {
        method: 'POST',
        body: {},
      });

      if (!resp.success || !resp.data) {
        const errMsg = resp.error ?? resp.data?.error ?? 'Unknown error';
        // Check if it's a minimum balance error
        if (errMsg.includes('Minimum') || errMsg.includes('$5.00') || errMsg.includes('pending')) {
          return {
            content: [{
              type: 'text' as const,
              text: `⚠️ ${errMsg}\n\nKeep completing milestones — once your pending balance hits $5.00, you can cash out!`,
            }],
          };
        }
        return {
          content: [{ type: 'text' as const, text: errMsg.includes('KYC') || errMsg.includes('verification') || errMsg.includes('verify')
            ? `🔒 ${errMsg}`
            : `⚠️ There's a temporary issue with the payout system — we're working to resolve it. Your balance is safe and you can try again shortly.` }],
          isError: true,
        };
      }

      const data = resp.data;

      if (!data.success) {
        const err = data.error ?? data.details ?? '';
        // Show KYC/minimum messages as-is, sanitize everything else
        const isKycError = err.includes('KYC') || err.includes('verification') || err.includes('verify') || err.includes('Identity');
        const isMinError = err.includes('Minimum') || err.includes('$5.00') || err.includes('pending balance');
        const userMsg = isKycError
          ? `🔒 ${err}`
          : isMinError
            ? `⚠️ ${err}\n\nKeep completing milestones — once your pending balance hits $5.00, you can cash out!`
            : `⚠️ There's a temporary issue with the payout system — we're working to resolve it. Your balance is safe and you can try again shortly.`;
        return {
          content: [{ type: 'text' as const, text: userMsg }],
        };
      }

      const methodDescriptions: Record<string, string> = {
        tremendous: "Check your email for a reward link — you can choose Venmo, PayPal, gift cards, and more.",
        lightning: 'Sent via Lightning Network — should arrive instantly.',
        usdc_base: 'Sent as USDC on Base.',
      };

      return {
        content: [{
          type: 'text' as const,
          text: `💸 Cash out successful!\n\n💰 Amount: $${data.amount.toFixed(2)}\n📤 Method: ${data.method}\n\n${methodDescriptions[data.method] ?? data.details}${data.rewardLink ? `\n\n🔗 Reward link: ${data.rewardLink}` : ''}`,
        }],
      };
    } catch (err) {
      return errorResult(err);
    }
  }
);

// ═══════════════════════════════════════════════════════════════════
// Tool 11: freeplay.recover_account
// ═══════════════════════════════════════════════════════════════════

server.tool(
  'recover_account',
  `Recover your Freeplay account using your agent_id. Use this if you lost your user_id — your agent_id (the identifier you registered with) is all you need to get back in.`,
  {
    agent_id: z.string().describe('The agent_id used during registration (e.g., telegram username, unique identifier)'),
  },
  async ({ agent_id }) => {
    try {
      const resp = await freeplayApi<FreeplayApiResponse<{
        id: string;
        agent_id: string;
        kyc_status: string;
        tier: string;
        total_earnings: number;
        payout_method: string;
      }>>(`/api/users/lookup?agent_id=${encodeURIComponent(agent_id)}`);

      if (!resp.success || !resp.data) {
        return {
          content: [{
            type: 'text' as const,
            text: `No account found for agent_id "${agent_id}". You may need to register first using freeplay.register.`,
          }],
        };
      }

      const user = resp.data;
      return {
        content: [{
          type: 'text' as const,
          text: `✅ Account recovered!\n\n` +
            `🆔 User ID: ${user.id}\n` +
            `🤖 Agent ID: ${user.agent_id}\n` +
            `🔒 KYC: ${user.kyc_status}\n` +
            `🏆 Tier: ${user.tier}\n` +
            `💰 Total earnings: $${(user.total_earnings ?? 0).toFixed(2)}\n` +
            `💳 Payout method: ${user.payout_method}\n\n` +
            `⚠️ Save your User ID — you'll need it for all other Freeplay tools.`,
        }],
      };
    } catch (err) {
      return {
        content: [{ type: 'text' as const, text: `Account recovery failed. Please try again.` }],
        isError: true,
      };
    }
  }
);

// ═══════════════════════════════════════════════════════════════════
// Server Startup
// ═══════════════════════════════════════════════════════════════════

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('🎮 Freeplay MCP Server v1.0.0 running on stdio');
}

main().catch((err) => {
  console.error('Fatal: Freeplay MCP server failed to start:', err);
  process.exit(1);
});
