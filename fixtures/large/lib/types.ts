export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';
export type Size = 'sm' | 'md' | 'lg';

export interface Money {
  amount: number;
  currency: 'GBP' | 'EUR' | 'USD';
}

export interface Person {
  name: string;
  email: string;
  roles: string[];
}
