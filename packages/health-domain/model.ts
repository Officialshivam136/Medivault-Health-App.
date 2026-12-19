export type Category =
  | "Lab report"
  | "Prescription"
  | "Consultation"
  | "Imaging"
  | "Discharge summary"
  | "Diagnosis"
  | "Surgery";
export interface HealthRecord {
  id: string;
  title: string;
  category: Category;
  provider: string;
  date: string;
  source: string;
  note: string;
  attachment?: string;
  filename?: string;
}
export interface Medication {
  id: string;
  name: string;
  strength: string;
  frequency: string;
  doctor: string;
  active: boolean;
  source: string;
}
export interface Grant {
  id: string;
  doctor: string;
  clinic: string;
  purpose: string;
  categories: string[];
  from: string;
  until: string;
  expiry: string;
  status: string;
}
export interface Wallet {
  profile: {
    name: string;
    id: string;
    blood: string;
    allergies: string;
    reminders: boolean;
  };
  records: HealthRecord[];
  medications: Medication[];
  grants: Grant[];
  history: string[];
}
