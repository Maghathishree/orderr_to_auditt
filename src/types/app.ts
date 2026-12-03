export type UserRole = 'salesman' | 'admin' | 'production' | 'accountant' | 'owner';

export interface UserProfile {
  id: number;
  uid: string;
  username: string;
  email: string;
  fullName: string;
  role: UserRole;
  phone?: string;
  assignedRegion?: string;
}

export interface CompanySettings {
  id: number;
  companyName: string;
  gstin: string;
  stateName: string;
  stateCode: string;
  address: string;
  phone: string;
  email: string;
  varianceToleranceBps: number;
  currentFinancialYear: string;
  nextInvoiceSeq: number;
  nextCreditNoteSeq: number;
}

export interface Customer {
  id: number;
  code: string;
  name: string;
  customerType: 'retailer' | 'distributor';
  gstin: string;
  stateName: string;
  stateCode: string;
  address: string;
  phone: string;
  assignedSalesmanId: number | null;
  creditLimitPaisa: number;
}

export interface Supplier {
  id: number;
  code: string;
  name: string;
  gstin: string;
  stateName: string;
  stateCode: string;
  address: string;
  phone: string;
}

export interface ItemSnapshot {
  itemId: number;
  sku: string;
  name: string;
  category: 'raw_material' | 'packaging' | 'finished_good';
  productCategory: string;
  baseUnit: string;
  displayUnit: string;
  unitScaleToBase: number;
  hsnCode: string;
  gstRateBps: number;
  standardRatePaisa: number;
  packWeightGrams: number | null;
  packetsPerCarton: number | null;
  recipeId: number | null;
  pouchItemId: number | null;
  cartonItemId: number | null;
  isBenchmarkItem: boolean;
  isActive: boolean;
  onHandMilli: number;
  onHandDisplay: string;
  reservedMilli: number;
  reservedDisplay: string;
  availableMilli: number;
  availableDisplay: string;
  stockValuePaisa: number;
  weightedAvgRatePaisa: number;
  reorderLevelMilli: number;
  reorderLevelDisplay: string;
  isLowStock: boolean;
  fullCartons: number;
  loosePackets: number;
}

export interface ProductCatalogItem {
  itemId: number;
  sku: string;
  name: string;
  productCategory: string;
  hsnCode: string;
  gstRateBps: number;
  packWeightGrams: number | null;
  packetsPerCarton: number | null;
  sellingPricePaisa: number;
  reorderLevelMilli: number;
  reorderLevelDisplay: string;
  recipeId: number | null;
  recipeCode: string | null;
  recipeName: string | null;
  expectedPacketsPerBatch: number | null;
  pouchItemId: number | null;
  cartonItemId: number | null;
  isBenchmarkItem: boolean;
  isActive: boolean;
  onHandPackets: number;
  reservedPackets: number;
  availablePackets: number;
}

export interface Recipe {
  id: number;
  code: string;
  name: string;
  productFamily: string;
  expectedBatchWeightGrams: number;
  notes: string;
  ingredients: Array<{
    id: number;
    recipeId: number;
    itemId: number;
    itemName: string;
    displayUnit: string;
    unitScaleToBase: number;
    qtyMilliPerBatch: number;
    unitLabel: string;
    notes: string;
  }>;
}

export interface PriceListItem {
  id: number;
  priceListId: number;
  itemId: number;
  customerId: number | null;
  pricePaisaPerPacket: number;
  minQtyPackets: number;
}

export interface BootstrapData {
  settings: CompanySettings;
  customers: Customer[];
  suppliers: Supplier[];
  items: ItemSnapshot[];
  products: ProductCatalogItem[];
  recipes: Recipe[];
  priceListItems: PriceListItem[];
}

export interface OrderLine {
  id: number;
  orderId: number;
  itemId: number;
  itemName: string;
  sku: string;
  packetsPerCarton: number | null;
  orderedPackets: number;
  approvedPackets: number;
  orderUnit: 'packet' | 'carton';
  inputQty: number;
  unitPricePaisa: number;
  originalPackets: number;
  originalUnitPricePaisa: number;
  lineTaxablePaisa: number;
  gstRateBps: number;
}

export interface Order {
  id: number;
  orderNo: string;
  clientOrderId: string | null;
  customerId: number;
  customerName: string;
  customerState: string;
  customerStateCode: string;
  salesmanId: number;
  salesmanName: string;
  status: 'submitted' | 'approved' | 'invoiced' | 'dispatched' | 'rejected' | 'on_hold' | 'cancelled';
  parentOrderId: number | null;
  totalTaxablePaisa: number;
  totalGstPaisa: number;
  totalAmountPaisa: number;
  rejectionReason: string;
  holdReason: string;
  adminNotes: string;
  createdOffline: boolean;
  syncedAt: string | null;
  createdAt: string;
  approvedAt: string | null;
  invoicedAt: string | null;
  dispatchedAt: string | null;
  version: number;
  lines: OrderLine[];
}

export interface InvoiceLine {
  id: number;
  invoiceId: number;
  itemId: number;
  itemName: string;
  hsnCode: string;
  qtyPackets: number;
  unitPricePaisa: number;
  taxableValuePaisa: number;
  gstRateBps: number;
  cgstPaisa: number;
  sgstPaisa: number;
  igstPaisa: number;
  totalPaisa: number;
}

export interface Invoice {
  id: number;
  invoiceNo: string;
  financialYear: string;
  sequenceNo: number;
  orderId: number;
  orderNo: string;
  orderStatus: string;
  orderVersion: number;
  customerId: number;
  customerName: string;
  customerGstin: string;
  customerAddress: string;
  customerPhone: string;
  placeOfSupplyState: string;
  placeOfSupplyCode: string;
  isInterState: boolean;
  taxableValuePaisa: number;
  cgstPaisa: number;
  sgstPaisa: number;
  igstPaisa: number;
  totalAmountPaisa: number;
  paidAmountPaisa: number;
  outstandingPaisa: number;
  status: 'posted' | 'cancelled';
  issuedAt: string;
  dueDate: string;
  cancelledAt: string | null;
  cancelReason: string;
  version: number;
  lines: InvoiceLine[];
  dispatch: {
    id: number;
    dispatchNo: string;
    vehicleNo: string;
    driverName: string;
    notes: string;
    dispatchedAt: string;
  } | null;
  creditNote: {
    id: number;
    creditNoteNo: string;
    reason: string;
    goodsReturnedToStock: boolean;
    issuedAt: string;
  } | null;
}

export interface ProductionRun {
  id: number;
  runNo: string;
  recipeId: number;
  recipeName: string;
  finishedItemId: number;
  productName: string;
  packetsPerCarton: number | null;
  batchCountMilli: number;
  expectedPackets: number;
  actualGoodPackets: number;
  damagedPouches: number;
  cartonsUsed: number;
  loosePackets: number;
  labourCostPaisa: number;
  gasPowerCostPaisa: number;
  otherOverheadPaisa: number;
  rawMaterialCostPaisa: number;
  packagingCostPaisa: number;
  totalCostPaisa: number;
  costPerPacketPaisa: number;
  status: 'in_progress' | 'completed_pending_review' | 'closed';
  yieldVarianceBps: number;
  varianceFlagged: boolean;
  varianceSummary: string;
  varianceReason: string;
  overheadsAfterDispatch: boolean;
  batchCode: string;
  expiryDate: string;
  startedAt: string;
  completedAt: string | null;
  closedAt: string | null;
  version: number;
  materials: Array<{
    id: number;
    itemId: number;
    itemName: string;
    displayUnit: string;
    unitScaleToBase: number;
    plannedQtyMilli: number;
    issuedQtyMilli: number;
    extraIssuedQtyMilli: number;
    returnedQtyMilli: number;
    netConsumedQtyMilli: number;
    plannedDisplay: string;
    issuedDisplay: string;
    netConsumedDisplay: string;
    ratePaisaAtIssue: number;
    costPaisa: number;
    varianceBps: number;
    varianceFlagged: boolean;
    varianceReason: string;
  }>;
  wastageBreakdown: {
    damagedPouchesCostPaisa: number;
    excessMaterialCostPaisa: number;
    totalIdentifiedWastagePaisa: number;
  };
}

export interface PollSummary {
  role: UserRole;
  badges: {
    newOrders: number;
    toInvoice: number;
    toDispatch: number;
    runsInProgress: number;
    runsToClose: number;
    varianceAlerts: number;
    fgShortages: number;
    materialShortages: number;
  };
  latestAuditId: number;
  serverTime: string;
}

export interface OfflineOrderDraft {
  clientOrderId: string;
  salesmanUsername: string;
  customerId: number;
  customerName: string;
  lines: Array<{
    itemId: number;
    itemName: string;
    qty: number;
    unit: 'packet' | 'carton';
    unitPricePaisa: number;
    packetsPerCarton: number;
    gstRateBps: number;
  }>;
  estimatedTotalPaisa: number;
  status: 'waiting' | 'failed';
  errorReason: string;
  createdAt: string;
  attempts: number;
}

export interface SalesKpiSummary {
  totalOrdersSubmitted: number;
  activeOrdersCount: number;
  pendingOrders: number;
  approvedOrders: number;
  invoicedOrders: number;
  dispatchedOrders: number;
  rejectedOrders: number;
  cancelledOrders: number;
  totalPacketsOrdered: number;
  totalSalesValuePaisa: number;
  submittedOrderValuePaisa: number;
  pendingOrderValuePaisa: number;
  approvedOrderValuePaisa: number;
  invoicedSalesPaisa: number;
  dispatchedSalesPaisa: number;
  totalCollectionsPaisa: number;
  outstandingDuesPaisa: number;
}

export interface SalesPeriodBucket {
  periodKey: string;
  label: string;
  orderCount: number;
  packets: number;
  submittedValuePaisa: number;
  invoicedValuePaisa: number;
  dispatchedValuePaisa: number;
}

export interface SalesmanComparisonRow {
  salesmanId: number;
  username: string;
  fullName: string;
  assignedRegion: string;
  totalOrdersSubmitted: number;
  activeOrdersCount: number;
  pendingOrders: number;
  approvedOrders: number;
  invoicedOrders: number;
  dispatchedOrders: number;
  excludedOrders: number;
  totalPacketsOrdered: number;
  submittedValuePaisa: number;
  invoicedSalesPaisa: number;
  dispatchedSalesPaisa: number;
  collectedPaisa: number;
  outstandingPaisa: number;
}

export interface SalesReportData {
  register: Invoice[];
  customerWise: Array<{
    customerId: number;
    customerName: string;
    stateName: string;
    orderCount: number;
    packetsOrdered: number;
    orderedValuePaisa: number;
    dispatchedValuePaisa: number;
    invoiceCount: number;
    taxablePaisa: number;
    gstPaisa: number;
    totalPaisa: number;
    paidPaisa: number;
    outstandingPaisa: number;
  }>;
  productWise: Array<{
    itemId: number;
    itemName: string;
    hsnCode: string;
    orderCount: number;
    orderedPackets: number;
    orderedValuePaisa: number;
    dispatchedPackets: number;
    dispatchedValuePaisa: number;
    qtyPackets: number;
    taxablePaisa: number;
    gstPaisa: number;
    totalPaisa: number;
  }>;
  summary: {
    postedCount: number;
    cancelledCount: number;
    taxablePaisa: number;
    cgstPaisa: number;
    sgstPaisa: number;
    igstPaisa: number;
    totalPaisa: number;
    collectedPaisa: number;
    outstandingPaisa: number;
  };
  kpis: SalesKpiSummary;
  periodKpis: SalesKpiSummary;
  dailySummary: {
    today: SalesPeriodBucket;
    days: SalesPeriodBucket[];
  };
  weeklySummary: {
    currentWeek: SalesPeriodBucket;
    weeks: SalesPeriodBucket[];
  };
  monthlySummary: {
    currentMonth: SalesPeriodBucket;
    months: SalesPeriodBucket[];
  };
  timeSeries: SalesPeriodBucket[];
  salesmanComparison: SalesmanComparisonRow[];
}

