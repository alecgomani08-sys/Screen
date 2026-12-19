import crypto from 'node:crypto';

export interface CreditRechargeRequest {
  userId: string;
  credits: number;
  methodLabel: string;
}

export interface CreditRechargeReceipt {
  provider: string;
  mode: 'demo';
  referenceCode: string;
  creditsAdded: number;
  status: 'completed';
  disclaimer: string;
}

export interface PaymentProviderAdapter {
  providerId: string;
  isLiveGateway: boolean;
  processCreditRecharge(input: CreditRechargeRequest): Promise<CreditRechargeReceipt>;
}

export class DemoCreditPaymentAdapter implements PaymentProviderAdapter {
  providerId = 'demo_credit_adapter';
  isLiveGateway = false;

  async processCreditRecharge(input: CreditRechargeRequest): Promise<CreditRechargeReceipt> {
    if (!Number.isInteger(input.credits) || input.credits < 10 || input.credits > 5000) {
      throw new Error('Credit recharge must be an integer between 10 and 5000 credits');
    }
    const referenceCode = `DEMO-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    return {
      provider: this.providerId,
      mode: 'demo',
      referenceCode,
      creditsAdded: input.credits,
      status: 'completed',
      disclaimer:
        'Demo credit allocation only. No real card or external payment provider was charged.',
    };
  }
}

export const paymentAdapter: PaymentProviderAdapter = new DemoCreditPaymentAdapter();
