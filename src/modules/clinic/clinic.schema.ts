import type { Document, IndexDescription, ObjectId } from "mongodb";

export const CLINIC_COLLECTION_NAME = "clinics";

export const CLINIC_DEFAULT_IS_ACTIVE = true;

export const WEEKDAYS = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export interface OpeningHoursRange {
  open: string;
  close: string;
}

export type OpeningHours = Partial<Record<Weekday, OpeningHoursRange | null>>;

export interface GeoPoint {
  type: "Point";
  /** GeoJSON coordinates: [longitude, latitude]. */
  coordinates: [number, number];
}

export interface ClinicDocument extends Document {
  _id: ObjectId;
  name: string;
  slug: string;
  description?: string | null;
  logo?: string | null;
  images: string[];
  email?: string | null;
  phone?: string | null;
  address: string;
  city?: string | null;
  state?: string | null;
  country?: string | null;
  postalCode?: string | null;
  location?: GeoPoint | null;
  facilities: string[];
  openingHours: OpeningHours;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateClinicInput {
  name: string;
  slug: string;
  description?: string | null;
  logo?: string | null;
  images?: string[];
  email?: string | null;
  phone?: string | null;
  address: string;
  city?: string | null;
  state?: string | null;
  country?: string | null;
  postalCode?: string | null;
  location?: GeoPoint | null;
  facilities?: string[];
  openingHours?: OpeningHours;
  isActive?: boolean;
}

const EMAIL_PATTERN = "^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}$";
const PHONE_PATTERN = "^\\+?[0-9(][0-9()\\-\\s]{5,16}[0-9]$";
const SLUG_PATTERN = "^[a-z0-9]+(?:-[a-z0-9]+)*$";
const TIME_PATTERN = "^([01][0-9]|2[0-3]):[0-5][0-9]$";

const openingHoursDayValidator: Document = {
  bsonType: ["object", "null"],
  required: ["open", "close"],
  additionalProperties: false,
  properties: {
    open: {
      bsonType: "string",
      pattern: TIME_PATTERN,
      description: "Opening time in 24-hour HH:MM format.",
    },
    close: {
      bsonType: "string",
      pattern: TIME_PATTERN,
      description: "Closing time in 24-hour HH:MM format.",
    },
  },
};

const openingHoursProperties: Document = Object.fromEntries(
  WEEKDAYS.map((day) => [day, openingHoursDayValidator]),
);

export const clinicCollectionValidator: Document = {
  $jsonSchema: {
    bsonType: "object",
    title: "Clinic",
    required: [
      "name",
      "slug",
      "address",
      "images",
      "facilities",
      "openingHours",
      "isActive",
      "createdAt",
      "updatedAt",
    ],
    additionalProperties: false,
    properties: {
      _id: { bsonType: "objectId" },
      name: {
        bsonType: "string",
        minLength: 1,
        maxLength: 150,
        description: "Clinic name (1-150 characters).",
      },
      slug: {
        bsonType: "string",
        minLength: 1,
        maxLength: 120,
        pattern: SLUG_PATTERN,
        description: "Unique URL-safe slug: lowercase letters, digits and single hyphens.",
      },
      description: {
        bsonType: ["string", "null"],
        minLength: 1,
        maxLength: 2000,
        description: "Optional clinic description (max 2000 characters) or null.",
      },
      logo: {
        bsonType: ["string", "null"],
        minLength: 1,
        maxLength: 2048,
        description: "Optional logo URL or storage path, or null.",
      },
      images: {
        bsonType: "array",
        maxItems: 20,
        items: { bsonType: "string", minLength: 1, maxLength: 2048 },
        description: "Image URLs or storage paths (may be empty).",
      },
      email: {
        bsonType: ["string", "null"],
        maxLength: 254,
        pattern: EMAIL_PATTERN,
        description: "Optional contact email address; validated when provided, or null.",
      },
      phone: {
        bsonType: ["string", "null"],
        maxLength: 20,
        pattern: PHONE_PATTERN,
        description:
          "Optional contact phone number (7-20 chars; digits, optional leading +, spaces, hyphens, parentheses), or null.",
      },
      address: {
        bsonType: "string",
        minLength: 1,
        maxLength: 300,
        description: "Street address (1-300 characters).",
      },
      city: {
        bsonType: ["string", "null"],
        minLength: 1,
        maxLength: 100,
        description: "Optional city, or null.",
      },
      state: {
        bsonType: ["string", "null"],
        minLength: 1,
        maxLength: 100,
        description: "Optional state or region, or null.",
      },
      country: {
        bsonType: ["string", "null"],
        minLength: 1,
        maxLength: 100,
        description: "Optional country, or null.",
      },
      postalCode: {
        bsonType: ["string", "null"],
        minLength: 1,
        maxLength: 30,
        description: "Optional postal or ZIP code, or null.",
      },
      location: {
        bsonType: ["object", "null"],
        required: ["type", "coordinates"],
        additionalProperties: false,
        properties: {
          type: {
            bsonType: "string",
            enum: ["Point"],
            description: "GeoJSON geometry type; must be Point.",
          },
          coordinates: {
            bsonType: "array",
            minItems: 2,
            maxItems: 2,
            items: [
              {
                bsonType: "number",
                minimum: -180,
                maximum: 180,
                description: "Longitude (-180 to 180).",
              },
              {
                bsonType: "number",
                minimum: -90,
                maximum: 90,
                description: "Latitude (-90 to 90).",
              },
            ],
            description: "GeoJSON coordinates: [longitude, latitude].",
          },
        },
        description: "Optional GeoJSON Point, or null.",
      },
      facilities: {
        bsonType: "array",
        maxItems: 50,
        items: { bsonType: "string", minLength: 1, maxLength: 120 },
        description: "Available facilities (may be empty).",
      },
      openingHours: {
        bsonType: "object",
        additionalProperties: false,
        properties: openingHoursProperties,
        description:
          "Weekly opening hours keyed by lowercase weekday. Each day is { open, close } in 24-hour HH:MM format, or null when closed.",
      },
      isActive: {
        bsonType: "bool",
        description: "Whether the clinic is active and visible.",
      },
      createdAt: {
        bsonType: "date",
        description: "Timestamp when the clinic was created.",
      },
      updatedAt: {
        bsonType: "date",
        description: "Timestamp of the most recent update.",
      },
    },
  },
};

export const clinicIndexes: IndexDescription[] = [
  {
    key: { slug: 1 },
    name: "slug_1",
    unique: true,
  },
  {
    key: { location: "2dsphere" },
    name: "location_2dsphere",
  },
  {
    key: { city: 1 },
    name: "city_1",
  },
  {
    key: { isActive: 1 },
    name: "isActive_1",
  },
];
