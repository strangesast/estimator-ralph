/**
 * Material cost code catalog — data model and CRUD.
 * Material codes are stored as catalog versions (immutable snapshots).
 * Schema: 79 columns matching the Excel 'Material Cost Codes' sheet.
 */

import {
  generateId,
  createCatalogVersion,
  getLatestCatalogVersion,
  logAuditEvent,
} from './db.js';
import { parseCSV } from './cost-codes.js';

const CATALOG_TYPE = 'material_codes';

/**
 * All 79 columns for the material cost code schema.
 * @type {string[]}
 */
export const MATERIAL_CODE_COLUMNS = [
  // Core identification (1-5)
  'code',
  'description',
  'division',
  'category',
  'subcategory',
  // Cost & pricing (6-12)
  'unitCost',
  'purchaseUnit',
  'costPer',
  'priceDate',
  'priceSource',
  'listPrice',
  'discount',
  // Supplier info (13-20)
  'supplier',
  'supplierPartNumber',
  'manufacturer',
  'manufacturerPartNumber',
  'brand',
  'supplierContact',
  'supplierPhone',
  'supplierEmail',
  // Product specifications (21-40)
  'productType',
  'material',
  'grade',
  'finish',
  'color',
  'width',
  'height',
  'depth',
  'length',
  'diameter',
  'thickness',
  'weight',
  'weightUnit',
  'size',
  'sizeUnit',
  'density',
  'strength',
  'rValue',
  'fireRating',
  'specification',
  // Units & conversions (41-48)
  'purchaseUnitSize',
  'coverageRate',
  'coverageUnit',
  'yieldRate',
  'yieldUnit',
  'conversionFactor',
  'conversionFromUnit',
  'conversionToUnit',
  // Waste & overage (49-52)
  'wasteFactor',
  'overagePct',
  'minimumOrder',
  'orderIncrement',
  // Installation (53-60)
  'installUnit',
  'installRate',
  'installCrewSize',
  'installProductionRate',
  'installProductionUnit',
  'laborCostCode',
  'equipmentRequired',
  'setupTime',
  // Logistics (61-68)
  'leadTimeDays',
  'shelfLife',
  'storageRequirements',
  'hazmat',
  'packagingType',
  'unitsPerPackage',
  'palletQuantity',
  'freightClass',
  // Compliance & standards (69-74)
  'astmStandard',
  'aciStandard',
  'greenCertification',
  'vocContent',
  'recycledContent',
  'madeInUSA',
  // Tracking & status (75-79)
  'costType',
  'taxable',
  'status',
  'notes',
  'lastUpdated',
];

/**
 * Key columns shown by default in the table view.
 * @type {string[]}
 */
export const MATERIAL_CODE_KEY_COLUMNS = [
  'code',
  'description',
  'unitCost',
  'purchaseUnit',
  'supplier',
  'category',
  'status',
];

/**
 * Display headers for columns.
 * @type {Record<string, string>}
 */
export const MATERIAL_CODE_HEADERS = {
  code: 'Code',
  description: 'Description',
  division: 'Division',
  category: 'Category',
  subcategory: 'Subcategory',
  unitCost: 'Unit Cost',
  purchaseUnit: 'Purchase Unit',
  costPer: 'Cost Per',
  priceDate: 'Price Date',
  priceSource: 'Price Source',
  listPrice: 'List Price',
  discount: 'Discount',
  supplier: 'Supplier',
  supplierPartNumber: 'Supplier Part #',
  manufacturer: 'Manufacturer',
  manufacturerPartNumber: 'Mfr Part #',
  brand: 'Brand',
  supplierContact: 'Supplier Contact',
  supplierPhone: 'Supplier Phone',
  supplierEmail: 'Supplier Email',
  productType: 'Product Type',
  material: 'Material',
  grade: 'Grade',
  finish: 'Finish',
  color: 'Color',
  width: 'Width',
  height: 'Height',
  depth: 'Depth',
  length: 'Length',
  diameter: 'Diameter',
  thickness: 'Thickness',
  weight: 'Weight',
  weightUnit: 'Weight Unit',
  size: 'Size',
  sizeUnit: 'Size Unit',
  density: 'Density',
  strength: 'Strength',
  rValue: 'R-Value',
  fireRating: 'Fire Rating',
  specification: 'Specification',
  purchaseUnitSize: 'Purchase Unit Size',
  coverageRate: 'Coverage Rate',
  coverageUnit: 'Coverage Unit',
  yieldRate: 'Yield Rate',
  yieldUnit: 'Yield Unit',
  conversionFactor: 'Conversion Factor',
  conversionFromUnit: 'From Unit',
  conversionToUnit: 'To Unit',
  wasteFactor: 'Waste Factor',
  overagePct: 'Overage %',
  minimumOrder: 'Min Order',
  orderIncrement: 'Order Increment',
  installUnit: 'Install Unit',
  installRate: 'Install Rate',
  installCrewSize: 'Crew Size',
  installProductionRate: 'Production Rate',
  installProductionUnit: 'Production Unit',
  laborCostCode: 'Labor Cost Code',
  equipmentRequired: 'Equipment Required',
  setupTime: 'Setup Time',
  leadTimeDays: 'Lead Time (Days)',
  shelfLife: 'Shelf Life',
  storageRequirements: 'Storage Requirements',
  hazmat: 'Hazmat',
  packagingType: 'Packaging Type',
  unitsPerPackage: 'Units/Package',
  palletQuantity: 'Pallet Qty',
  freightClass: 'Freight Class',
  astmStandard: 'ASTM Standard',
  aciStandard: 'ACI Standard',
  greenCertification: 'Green Cert',
  vocContent: 'VOC Content',
  recycledContent: 'Recycled Content',
  madeInUSA: 'Made in USA',
  costType: 'Cost Type',
  taxable: 'Taxable',
  status: 'Status',
  notes: 'Notes',
  lastUpdated: 'Last Updated',
};

/**
 * @typedef {Object} MaterialCode
 * @property {string} id
 * @property {string} code
 * @property {string} description
 * @property {string} division
 * @property {string} category
 * @property {string} subcategory
 * @property {string} unitCost
 * @property {string} purchaseUnit
 * @property {string} costPer
 * @property {string} priceDate
 * @property {string} priceSource
 * @property {string} listPrice
 * @property {string} discount
 * @property {string} supplier
 * @property {string} supplierPartNumber
 * @property {string} manufacturer
 * @property {string} manufacturerPartNumber
 * @property {string} brand
 * @property {string} supplierContact
 * @property {string} supplierPhone
 * @property {string} supplierEmail
 * @property {string} productType
 * @property {string} material
 * @property {string} grade
 * @property {string} finish
 * @property {string} color
 * @property {string} width
 * @property {string} height
 * @property {string} depth
 * @property {string} length
 * @property {string} diameter
 * @property {string} thickness
 * @property {string} weight
 * @property {string} weightUnit
 * @property {string} size
 * @property {string} sizeUnit
 * @property {string} density
 * @property {string} strength
 * @property {string} rValue
 * @property {string} fireRating
 * @property {string} specification
 * @property {string} purchaseUnitSize
 * @property {string} coverageRate
 * @property {string} coverageUnit
 * @property {string} yieldRate
 * @property {string} yieldUnit
 * @property {string} conversionFactor
 * @property {string} conversionFromUnit
 * @property {string} conversionToUnit
 * @property {string} wasteFactor
 * @property {string} overagePct
 * @property {string} minimumOrder
 * @property {string} orderIncrement
 * @property {string} installUnit
 * @property {string} installRate
 * @property {string} installCrewSize
 * @property {string} installProductionRate
 * @property {string} installProductionUnit
 * @property {string} laborCostCode
 * @property {string} equipmentRequired
 * @property {string} setupTime
 * @property {string} leadTimeDays
 * @property {string} shelfLife
 * @property {string} storageRequirements
 * @property {string} hazmat
 * @property {string} packagingType
 * @property {string} unitsPerPackage
 * @property {string} palletQuantity
 * @property {string} freightClass
 * @property {string} astmStandard
 * @property {string} aciStandard
 * @property {string} greenCertification
 * @property {string} vocContent
 * @property {string} recycledContent
 * @property {string} madeInUSA
 * @property {string} costType
 * @property {string} taxable
 * @property {string} status
 * @property {string} notes
 * @property {string} lastUpdated
 */

/**
 * Get all material codes from the latest catalog version.
 * @returns {Promise<MaterialCode[]>}
 */
export async function getMaterialCodes() {
  const version = await getLatestCatalogVersion(CATALOG_TYPE);
  if (!version) return [];
  return /** @type {MaterialCode[]} */ (version.data || []);
}

/**
 * Get a material code by its code field.
 * @param {string} code
 * @returns {Promise<MaterialCode|undefined>}
 */
export async function getMaterialCodeByCode(code) {
  const codes = await getMaterialCodes();
  return codes.find((c) => c.code === code);
}

/**
 * Get the current catalog version info.
 * @returns {Promise<Record<string, any>|undefined>}
 */
export async function getMaterialCodeVersion() {
  return getLatestCatalogVersion(CATALOG_TYPE);
}

/**
 * Save a full set of material codes as a new catalog version.
 * @param {MaterialCode[]} materialCodes
 * @param {string} author
 * @param {string} changeSummary
 * @returns {Promise<Record<string, any>>}
 */
async function saveMaterialCodes(materialCodes, author, changeSummary) {
  const version = await createCatalogVersion(CATALOG_TYPE, materialCodes, author, changeSummary);
  await logAuditEvent('update_catalog', CATALOG_TYPE, version.id, version.versionId, author, { changeSummary });
  return version;
}

/**
 * Create a new material code.
 * @param {Omit<MaterialCode, 'id'>} data
 * @param {string} [author]
 * @returns {Promise<MaterialCode>}
 */
export async function createMaterialCode(data, author = 'system') {
  const codes = await getMaterialCodes();
  /** @type {MaterialCode} */
  const newCode = { ...data, id: generateId() };
  codes.push(newCode);
  await saveMaterialCodes(codes, author, `Added material code ${data.code}`);
  return newCode;
}

/**
 * Update an existing material code by id.
 * @param {string} id
 * @param {Partial<MaterialCode>} updates
 * @param {string} [author]
 * @returns {Promise<MaterialCode|undefined>}
 */
export async function updateMaterialCode(id, updates, author = 'system') {
  const codes = await getMaterialCodes();
  const idx = codes.findIndex((c) => c.id === id);
  if (idx === -1) return undefined;
  codes[idx] = { ...codes[idx], ...updates };
  await saveMaterialCodes(codes, author, `Updated material code ${codes[idx].code}`);
  return codes[idx];
}

/**
 * Delete a material code by id.
 * @param {string} id
 * @param {string} [author]
 * @returns {Promise<boolean>}
 */
export async function deleteMaterialCode(id, author = 'system') {
  const codes = await getMaterialCodes();
  const idx = codes.findIndex((c) => c.id === id);
  if (idx === -1) return false;
  const removed = codes.splice(idx, 1)[0];
  await saveMaterialCodes(codes, author, `Deleted material code ${removed.code}`);
  return true;
}

/**
 * Import material codes from a CSV string.
 * First row is treated as headers. Columns are mapped by header name or position.
 * @param {string} csvString
 * @param {string} [author]
 * @returns {Promise<{ imported: number, codes: MaterialCode[] }>}
 */
export async function importMaterialCodesFromCSV(csvString, author = 'system') {
  const rows = parseCSV(csvString);
  if (rows.length < 2) {
    return { imported: 0, codes: [] };
  }

  // Normalize headers: lowercase, strip spaces/underscores/hyphens
  const headers = rows[0].map((h) => h.toLowerCase().replace(/[\s_-]+/g, ''));

  // Build a mapping from normalized header to column index
  /** @type {Record<string, number>} */
  const headerIndex = {};
  for (let i = 0; i < headers.length; i++) {
    headerIndex[headers[i]] = i;
  }

  /**
   * Get a value from a row by trying multiple header aliases or falling back to position.
   * @param {string[]} row
   * @param {string[]} aliases
   * @param {number} fallbackIdx
   * @returns {string}
   */
  function getValue(row, aliases, fallbackIdx) {
    for (const alias of aliases) {
      const idx = headerIndex[alias];
      if (idx !== undefined && idx < row.length) {
        return row[idx];
      }
    }
    if (fallbackIdx < row.length) {
      return row[fallbackIdx];
    }
    return '';
  }

  /** @type {MaterialCode[]} */
  const codes = [];

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];

    /** @type {MaterialCode} */
    const mc = {
      id: generateId(),
      code: getValue(row, ['code', 'materialcode', 'costcode', 'accountingcode'], 0),
      description: getValue(row, ['description', 'desc', 'itemdescription'], 1),
      division: getValue(row, ['division', 'div'], 2),
      category: getValue(row, ['category', 'cat'], 3),
      subcategory: getValue(row, ['subcategory', 'subcat'], 4),
      unitCost: getValue(row, ['unitcost', 'cost', 'price'], 5),
      purchaseUnit: getValue(row, ['purchaseunit', 'unit', 'uom'], 6),
      costPer: getValue(row, ['costper'], 7),
      priceDate: getValue(row, ['pricedate'], 8),
      priceSource: getValue(row, ['pricesource'], 9),
      listPrice: getValue(row, ['listprice'], 10),
      discount: getValue(row, ['discount'], 11),
      supplier: getValue(row, ['supplier', 'vendor'], 12),
      supplierPartNumber: getValue(row, ['supplierpartnumber', 'supplierpart', 'vendorpart'], 13),
      manufacturer: getValue(row, ['manufacturer', 'mfr'], 14),
      manufacturerPartNumber: getValue(row, ['manufacturerpartnumber', 'mfrpart', 'mfrpartnumber'], 15),
      brand: getValue(row, ['brand'], 16),
      supplierContact: getValue(row, ['suppliercontact'], 17),
      supplierPhone: getValue(row, ['supplierphone'], 18),
      supplierEmail: getValue(row, ['supplieremail'], 19),
      productType: getValue(row, ['producttype'], 20),
      material: getValue(row, ['material'], 21),
      grade: getValue(row, ['grade'], 22),
      finish: getValue(row, ['finish'], 23),
      color: getValue(row, ['color'], 24),
      width: getValue(row, ['width'], 25),
      height: getValue(row, ['height'], 26),
      depth: getValue(row, ['depth'], 27),
      length: getValue(row, ['length'], 28),
      diameter: getValue(row, ['diameter'], 29),
      thickness: getValue(row, ['thickness'], 30),
      weight: getValue(row, ['weight'], 31),
      weightUnit: getValue(row, ['weightunit'], 32),
      size: getValue(row, ['size'], 33),
      sizeUnit: getValue(row, ['sizeunit'], 34),
      density: getValue(row, ['density'], 35),
      strength: getValue(row, ['strength'], 36),
      rValue: getValue(row, ['rvalue'], 37),
      fireRating: getValue(row, ['firerating'], 38),
      specification: getValue(row, ['specification', 'spec'], 39),
      purchaseUnitSize: getValue(row, ['purchaseunitsize'], 40),
      coverageRate: getValue(row, ['coveragerate', 'coverage'], 41),
      coverageUnit: getValue(row, ['coverageunit'], 42),
      yieldRate: getValue(row, ['yieldrate', 'yield'], 43),
      yieldUnit: getValue(row, ['yieldunit'], 44),
      conversionFactor: getValue(row, ['conversionfactor'], 45),
      conversionFromUnit: getValue(row, ['conversionfromunit', 'fromunit'], 46),
      conversionToUnit: getValue(row, ['conversiontounit', 'tounit'], 47),
      wasteFactor: getValue(row, ['wastefactor', 'waste'], 48),
      overagePct: getValue(row, ['overagepct', 'overage'], 49),
      minimumOrder: getValue(row, ['minimumorder', 'minorder'], 50),
      orderIncrement: getValue(row, ['orderincrement'], 51),
      installUnit: getValue(row, ['installunit'], 52),
      installRate: getValue(row, ['installrate'], 53),
      installCrewSize: getValue(row, ['installcrewsize', 'crewsize'], 54),
      installProductionRate: getValue(row, ['installproductionrate', 'productionrate'], 55),
      installProductionUnit: getValue(row, ['installproductionunit', 'productionunit'], 56),
      laborCostCode: getValue(row, ['laborcostcode'], 57),
      equipmentRequired: getValue(row, ['equipmentrequired'], 58),
      setupTime: getValue(row, ['setuptime'], 59),
      leadTimeDays: getValue(row, ['leadtimedays', 'leadtime'], 60),
      shelfLife: getValue(row, ['shelflife'], 61),
      storageRequirements: getValue(row, ['storagerequirements', 'storage'], 62),
      hazmat: getValue(row, ['hazmat'], 63),
      packagingType: getValue(row, ['packagingtype', 'packaging'], 64),
      unitsPerPackage: getValue(row, ['unitsperpackage'], 65),
      palletQuantity: getValue(row, ['palletquantity', 'palletqty'], 66),
      freightClass: getValue(row, ['freightclass'], 67),
      astmStandard: getValue(row, ['astmstandard', 'astm'], 68),
      aciStandard: getValue(row, ['acistandard', 'aci'], 69),
      greenCertification: getValue(row, ['greencertification', 'greencert'], 70),
      vocContent: getValue(row, ['voccontent', 'voc'], 71),
      recycledContent: getValue(row, ['recycledcontent'], 72),
      madeInUSA: getValue(row, ['madeinusa'], 73),
      costType: getValue(row, ['costtype', 'type'], 74),
      taxable: getValue(row, ['taxable'], 75),
      status: getValue(row, ['status'], 76) || 'active',
      notes: getValue(row, ['notes'], 77),
      lastUpdated: getValue(row, ['lastupdated'], 78),
    };

    if (mc.code) {
      codes.push(mc);
    }
  }

  if (codes.length > 0) {
    await saveMaterialCodes(codes, author, `CSV import: ${codes.length} material codes`);
  }

  return { imported: codes.length, codes };
}
