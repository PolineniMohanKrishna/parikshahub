export interface DistrictInfo {
  code: string;
  name: string;
}

export const SAPTAGIRI_DISTRICTS: readonly DistrictInfo[] = [
  { code: 'D01', name: 'Saptagiri Central' },
  { code: 'D02', name: 'Tirumalagiri' },
  { code: 'D03', name: 'Vijayanagar' },
  { code: 'D04', name: 'Nandigama' },
  { code: 'D05', name: 'Kaveri Puram' },
  { code: 'D06', name: 'Amaravathi East' },
  { code: 'D07', name: 'Chandragiri' },
  { code: 'D08', name: 'Suryapet North' },
  { code: 'D09', name: 'Godavari Delta' },
  { code: 'D10', name: 'Krishna Nagar' },
  { code: 'D11', name: 'Tungabhadra' },
  { code: 'D12', name: 'Rajamundry West' },
  { code: 'D13', name: 'Palnadu' },
  { code: 'D14', name: 'Nallamala' },
  { code: 'D15', name: 'Bhimavaram' },
  { code: 'D16', name: 'Kurnool Plains' },
  { code: 'D17', name: 'Vizag Harbour' },
  { code: 'D18', name: 'Srikakulam Coast' },
  { code: 'D19', name: 'Adilabad Hills' },
  { code: 'D20', name: 'Warangal Fort' },
  { code: 'D21', name: 'Nalgonda South' },
  { code: 'D22', name: 'Khammam Valley' },
  { code: 'D23', name: 'Nellore Bay' },
  { code: 'D24', name: 'Prakasam' },
  { code: 'D25', name: 'Chittoor' },
  { code: 'D26', name: 'Kadapa' },
  { code: 'D27', name: 'Anantapur' },
  { code: 'D28', name: 'Medak' },
  { code: 'D29', name: 'Karimnagar' },
  { code: 'D30', name: 'Nizamabad' },
] as const;

export const VALID_DISTRICT_CODES = new Set(SAPTAGIRI_DISTRICTS.map((d) => d.code));
