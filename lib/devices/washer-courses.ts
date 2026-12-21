/**
 * Wash cycle names per course table and code, from LocalThings' translations
 * (MIT). Codes are not portable between tables: the same code names a
 * different cycle on another board generation.
 */
export const WASHER_COURSES: Record<string, Record<string, { en: string; nl?: string }>> = {
  "Table_00": {
    "01": {
      "en": "Normal",
      "nl": "Normaal"
    },
    "11": {
      "en": "Wool",
      "nl": "Wol"
    },
    "19": {
      "en": "Rinse + Spin",
      "nl": "Spoelen + centrifugeren"
    },
    "1B": {
      "en": "Boil Wash",
      "nl": "Koken"
    },
    "1E": {
      "en": "Kids",
      "nl": "Kids"
    },
    "1F": {
      "en": "Daily Wash",
      "nl": "Elke dag"
    },
    "2C": {
      "en": "Synthetics",
      "nl": "Synthetisch"
    },
    "2F": {
      "en": "Cotton",
      "nl": "Katoen"
    },
    "30": {
      "en": "Denim",
      "nl": "Jeans"
    },
    "31": {
      "en": "Dark Garment",
      "nl": "Donkere kleding"
    },
    "33": {
      "en": "Eco Drum Clean",
      "nl": "Eco trommelreiniging"
    },
    "34": {
      "en": "Super Eco Wash",
      "nl": "Super ecowash"
    },
    "35": {
      "en": "Outdoor Care",
      "nl": "Outdoor Care"
    },
    "37": {
      "en": "Baby Care",
      "nl": "Babykleding"
    },
    "3A": {
      "en": "Bedding",
      "nl": "Beddengoed"
    },
    "3B": {
      "en": "Spin Only",
      "nl": "Centrifugeren"
    },
    "3C": {
      "en": "Energy Saving",
      "nl": "Energiebesparing"
    },
    "3E": {
      "en": "Optimal Wash",
      "nl": "Optimal Wash"
    },
    "3F": {
      "en": "Ironing Eco Cotton",
      "nl": "Strijken eco katoen"
    },
    "41": {
      "en": "Gardening",
      "nl": "Tuinieren"
    },
    "42": {
      "en": "Active Wear",
      "nl": "Sport"
    },
    "43": {
      "en": "Sanitize",
      "nl": "Hygiëne"
    },
    "47": {
      "en": "Super Speed",
      "nl": "Super Speed"
    },
    "48": {
      "en": "Delicates",
      "nl": "Delicaat"
    },
    "50": {
      "en": "Cotton Dry",
      "nl": "Katoen drogen"
    },
    "51": {
      "en": "Synthetics Dry",
      "nl": "Synthetisch drogen"
    },
    "55": {
      "en": "Whites",
      "nl": "Witte was"
    },
    "57": {
      "en": "Self Clean+",
      "nl": "Self Clean+"
    },
    "5B": {
      "en": "Cotton",
      "nl": "Katoen"
    },
    "5C": {
      "en": "Extra Speed",
      "nl": "Extra snel"
    },
    "5D": {
      "en": "Super Eco Wash",
      "nl": "Super Eco"
    },
    "5E": {
      "en": "Delicates",
      "nl": "Fijne was"
    },
    "5F": {
      "en": "Baby Care",
      "nl": "Babyverzorging"
    },
    "60": {
      "en": "Outdoor",
      "nl": "Outdoor"
    },
    "61": {
      "en": "Dark Garment",
      "nl": "Donkere was"
    },
    "63": {
      "en": "Drum Clean",
      "nl": "Trommel reinigen"
    },
    "64": {
      "en": "Rinse + Spin",
      "nl": "Spoelen + centrifugeren"
    },
    "65": {
      "en": "Wool",
      "nl": "Wol"
    },
    "66": {
      "en": "Bedding",
      "nl": "Beddengoed"
    },
    "67": {
      "en": "Synthetics",
      "nl": "Synthetisch"
    },
    "68": {
      "en": "E Cotton",
      "nl": "Eco katoen"
    },
    "6B": {
      "en": "Spin Only",
      "nl": "Alleen centrifugeren"
    },
    "6C": {
      "en": "Denim",
      "nl": "Spijkergoed"
    },
    "70": {
      "en": "Heavy Duty",
      "nl": "Intensief"
    },
    "71": {
      "en": "Bedding",
      "nl": "Beddengoed"
    },
    "72": {
      "en": "Sanitize",
      "nl": "Hygiëne"
    },
    "73": {
      "en": "Rinse + Spin",
      "nl": "Spoelen + centrifugeren"
    },
    "74": {
      "en": "Active Wear",
      "nl": "Sportkleding"
    },
    "75": {
      "en": "Delicates",
      "nl": "Fijne was"
    },
    "77": {
      "en": "Perm Press",
      "nl": "Strijkvrij"
    },
    "78": {
      "en": "Quick Wash",
      "nl": "Snelle was"
    },
    "91": {
      "en": "Self Clean",
      "nl": "Self Clean"
    },
    "94": {
      "en": "Towels",
      "nl": "Handdoeken"
    },
    "9C": {
      "en": "Heavy Duty",
      "nl": "Intensief"
    },
    "9D": {
      "en": "Rinse + Spin",
      "nl": "Spoelen + centrifugeren"
    },
    "9E": {
      "en": "Perm Press",
      "nl": "Strijkvrij"
    },
    "9F": {
      "en": "Quick Wash",
      "nl": "Snelle was"
    },
    "A2": {
      "en": "Delicates",
      "nl": "Fijne was"
    },
    "A3": {
      "en": "Active Wear",
      "nl": "Sportkleding"
    },
    "A5": {
      "en": "Bedding",
      "nl": "Beddengoed"
    },
    "A9": {
      "en": "Sanitize",
      "nl": "Hygiëne"
    },
    "AA": {
      "en": "Whites",
      "nl": "Witte was"
    },
    "AB": {
      "en": "Eco Cold",
      "nl": "Eco koud"
    },
    "B1": {
      "en": "Self Clean+",
      "nl": "Self Clean+"
    },
    "BA": {
      "en": "Drain/Spin",
      "nl": "Afpompen/centrifugeren"
    },
    "BD": {
      "en": "Auto Optimal Wash",
      "nl": "Automatisch optimaal wassen"
    },
    "BE": {
      "en": "Cotton",
      "nl": "Katoen"
    },
    "BF": {
      "en": "Wool",
      "nl": "Wol"
    },
    "C1": {
      "en": "Power Bubble",
      "nl": "Power Bubble"
    },
    "C2": {
      "en": "Baby Care",
      "nl": "Babykleding"
    },
    "C3": {
      "en": "Outdoor",
      "nl": "Outdoor"
    },
    "C7": {
      "en": "Eco Drum Clean",
      "nl": "Eco trommelreiniging"
    },
    "CA": {
      "en": "Air Wash",
      "nl": "Air Wash"
    },
    "D0": {
      "en": "Cotton",
      "nl": "Katoen"
    },
    "D1": {
      "en": "E Cotton",
      "nl": "Eco katoen"
    },
    "D2": {
      "en": "Synthetics",
      "nl": "Synthetisch"
    },
    "D3": {
      "en": "Delicates",
      "nl": "Fijne was"
    },
    "D4": {
      "en": "Rinse + Spin",
      "nl": "Spoelen + centrifugeren"
    },
    "D5": {
      "en": "Drum Clean",
      "nl": "Trommel reinigen"
    },
    "D6": {
      "en": "Bedding",
      "nl": "Beddengoed"
    },
    "D7": {
      "en": "Outdoor Care",
      "nl": "Outdoorverzorging"
    },
    "D8": {
      "en": "Wool",
      "nl": "Wol"
    },
    "DA": {
      "en": "Super Eco Wash",
      "nl": "Super Eco"
    },
    "DB": {
      "en": "Super Speed",
      "nl": "Super Speed"
    },
    "DC": {
      "en": "15' Quick Wash",
      "nl": "15' Snelle was"
    },
    "E3": {
      "en": "Daily Wash",
      "nl": "Dagelijkse was"
    },
    "E4": {
      "en": "Anti Allergen",
      "nl": "Anti-allergie"
    },
    "E5": {
      "en": "Towels",
      "nl": "Handdoeken"
    },
    "E7": {
      "en": "Speed Wash+Dry",
      "nl": "Snel wassen+drogen"
    }
  },
  "Table_02": {
    "01": {
      "en": "Normal",
      "nl": "Normaal"
    },
    "02": {
      "en": "Extra Heavy Duty",
      "nl": "Extra intensief"
    },
    "03": {
      "en": "Super Eco Wash",
      "nl": "Super Eco"
    },
    "04": {
      "en": "Quick Wash",
      "nl": "Snelle was"
    },
    "05": {
      "en": "Wool/Lingerie",
      "nl": "Wol/Lingerie"
    },
    "06": {
      "en": "Bedding",
      "nl": "Beddengoed"
    },
    "07": {
      "en": "Outdoor",
      "nl": "Outdoor"
    },
    "08": {
      "en": "Rinse+Spin",
      "nl": "Spoelen+centrifugeren"
    },
    "09": {
      "en": "Drum Clean",
      "nl": "Trommel reinigen"
    },
    "0A": {
      "en": "Towels",
      "nl": "Handdoeken"
    },
    "0B": {
      "en": "Boil Wash",
      "nl": "Kookwas"
    },
    "0C": {
      "en": "Baby Care",
      "nl": "Babyverzorging"
    },
    "0D": {
      "en": "Spin Only",
      "nl": "Alleen centrifugeren"
    },
    "0E": {
      "en": "Cloudy Day",
      "nl": "Bewolkte dag"
    },
    "0F": {
      "en": "Pure Wash",
      "nl": "Zuivere was"
    },
    "10": {
      "en": "Spin Dry",
      "nl": "Droogcentrifugeren"
    },
    "11": {
      "en": "Summer Bedding",
      "nl": "Zomer beddengoed"
    },
    "12": {
      "en": "Cottons",
      "nl": "Katoen"
    },
    "13": {
      "en": "Black Cottons",
      "nl": "Zwart katoen"
    },
    "14": {
      "en": "Delicate Underwear",
      "nl": "Fijn ondergoed"
    },
    "15": {
      "en": "Activewear",
      "nl": "Sportkleding"
    },
    "16": {
      "en": "Blouses",
      "nl": "Blouses"
    },
    "17": {
      "en": "Downloaded",
      "nl": "Gedownload"
    },
    "18": {
      "en": "Soft Bubble",
      "nl": "Soft Bubble"
    },
    "19": {
      "en": "AI Wash",
      "nl": "AI Wash"
    },
    "1A": {
      "en": "Shirts",
      "nl": "Overhemden"
    },
    "1B": {
      "en": "Cotton",
      "nl": "Katoen"
    },
    "1C": {
      "en": "Eco 40-60",
      "nl": "Eco 40-60"
    },
    "1D": {
      "en": "Super Speed",
      "nl": "Super Speed"
    },
    "1E": {
      "en": "15' Quick Wash",
      "nl": "15' Snelle was"
    },
    "1F": {
      "en": "Intense Cold",
      "nl": "Intensief koud"
    },
    "20": {
      "en": "Hygiene Steam",
      "nl": "Hygiënisch stomen"
    },
    "21": {
      "en": "Colors",
      "nl": "Bonte was"
    },
    "22": {
      "en": "Wool",
      "nl": "Wol"
    },
    "23": {
      "en": "Outdoor",
      "nl": "Outdoor"
    },
    "24": {
      "en": "Bedding",
      "nl": "Beddengoed"
    },
    "25": {
      "en": "Synthetics",
      "nl": "Synthetisch"
    },
    "26": {
      "en": "Delicates",
      "nl": "Fijne was"
    },
    "27": {
      "en": "Rinse+Spin",
      "nl": "Spoelen+centrifugeren"
    },
    "28": {
      "en": "Drain/Spin",
      "nl": "Afpompen/centrifugeren"
    },
    "29": {
      "en": "Drum Clean+",
      "nl": "Drum Clean+"
    },
    "2A": {
      "en": "Jeans",
      "nl": "Spijkerbroek"
    },
    "2B": {
      "en": "AI Wash",
      "nl": "AI Wash"
    },
    "2D": {
      "en": "Silent Wash",
      "nl": "Stille was"
    },
    "2E": {
      "en": "Baby Care",
      "nl": "Babyverzorging"
    },
    "2F": {
      "en": "Activewear",
      "nl": "Sportkleding"
    },
    "30": {
      "en": "Cloudy Day",
      "nl": "Bewolkte dag"
    },
    "32": {
      "en": "Shirts",
      "nl": "Overhemden"
    },
    "33": {
      "en": "Towels",
      "nl": "Handdoeken"
    },
    "34": {
      "en": "Mixed",
      "nl": "Gemengd"
    },
    "35": {
      "en": "E Cotton",
      "nl": "Eco katoen"
    },
    "36": {
      "en": "Wash+Dry",
      "nl": "Wassen+drogen"
    },
    "37": {
      "en": "Air Wash",
      "nl": "Air Wash"
    },
    "38": {
      "en": "Cotton Dry",
      "nl": "Katoen drogen"
    },
    "39": {
      "en": "Synthetics Dry",
      "nl": "Synthetisch drogen"
    },
    "3A": {
      "en": "Drum Clean",
      "nl": "Trommel reinigen"
    },
    "51": {
      "en": "Super Speed",
      "nl": "Super Speed"
    },
    "52": {
      "en": "Eco Cold",
      "nl": "Eco koud"
    },
    "53": {
      "en": "Heavy Duty",
      "nl": "Intensief"
    },
    "54": {
      "en": "Towels",
      "nl": "Handdoeken"
    },
    "55": {
      "en": "Activewear",
      "nl": "Sportkleding"
    },
    "56": {
      "en": "Bedding",
      "nl": "Beddengoed"
    },
    "57": {
      "en": "Delicates",
      "nl": "Fijne was"
    },
    "58": {
      "en": "Wool",
      "nl": "Wol"
    },
    "59": {
      "en": "Perm Press",
      "nl": "Strijkvrij"
    },
    "5A": {
      "en": "Steam Sanitize",
      "nl": "Stoomhygiëne"
    },
    "5B": {
      "en": "Small Load",
      "nl": "Kleine lading"
    },
    "5C": {
      "en": "Outdoor",
      "nl": "Outdoor"
    },
    "5D": {
      "en": "Power Rinse",
      "nl": "Power spoelen"
    },
    "5E": {
      "en": "Rinse+Spin",
      "nl": "Spoelen+centrifugeren"
    },
    "5F": {
      "en": "Spin Only",
      "nl": "Alleen centrifugeren"
    },
    "60": {
      "en": "Self Clean+",
      "nl": "Self Clean+"
    },
    "63": {
      "en": "Power Steam",
      "nl": "Power Steam"
    },
    "64": {
      "en": "Steam Whites",
      "nl": "Witte was met stoom"
    },
    "65": {
      "en": "Colors",
      "nl": "Bonte was"
    },
    "66": {
      "en": "Denim",
      "nl": "Spijkergoed"
    },
    "67": {
      "en": "Steam Allergen",
      "nl": "Stoom anti-allergie"
    },
    "68": {
      "en": "Steam Bulky",
      "nl": "Stoom volumineuze was"
    },
    "69": {
      "en": "AI Wash",
      "nl": "AI wassen"
    },
    "6A": {
      "en": "Wool",
      "nl": "Wol"
    },
    "6B": {
      "en": "Denim",
      "nl": "Spijkergoed"
    },
    "6C": {
      "en": "Blouses",
      "nl": "Blouses"
    },
    "6D": {
      "en": "Delicates",
      "nl": "Fijne was"
    },
    "6E": {
      "en": "Active Wear",
      "nl": "Sportkleding"
    },
    "6F": {
      "en": "Bedding",
      "nl": "Beddengoed"
    },
    "70": {
      "en": "Towels",
      "nl": "Handdoeken"
    },
    "71": {
      "en": "Quick Wash",
      "nl": "Snelle was"
    },
    "72": {
      "en": "Shirts",
      "nl": "Overhemden"
    },
    "73": {
      "en": "Sanitize",
      "nl": "Hygiëne"
    },
    "74": {
      "en": "Drum Clean",
      "nl": "Trommel reinigen"
    },
    "75": {
      "en": "Outdoor",
      "nl": "Outdoor"
    },
    "76": {
      "en": "Baby Care",
      "nl": "Babyverzorging"
    },
    "77": {
      "en": "Cottons",
      "nl": "Katoen"
    },
    "78": {
      "en": "Rinse + Spin",
      "nl": "Spoelen + centrifugeren"
    },
    "79": {
      "en": "Spin Only",
      "nl": "Alleen centrifugeren"
    },
    "7C": {
      "en": "Whites",
      "nl": "Witte was"
    },
    "7D": {
      "en": "Bedding/Waterproof",
      "nl": "Beddengoed/waterdicht"
    },
    "7E": {
      "en": "Self-Clean",
      "nl": "Self Clean"
    },
    "7F": {
      "en": "Wool/Delicate",
      "nl": "Wol/fijne was"
    },
    "85": {
      "en": "Steam Normal",
      "nl": "Normaal met stoom"
    },
    "86": {
      "en": "Deep Wash",
      "nl": "Diep wassen"
    },
    "87": {
      "en": "Download",
      "nl": "Gedownload"
    },
    "88": {
      "en": "Pet Care",
      "nl": "Huisdierverzorging"
    },
    "8B": {
      "en": "Quick Wash",
      "nl": "Snelle was"
    },
    "8C": {
      "en": "AI OptiWash",
      "nl": "AI OptiWash"
    },
    "8F": {
      "en": "Intense Cold",
      "nl": "Intensief koud"
    },
    "96": {
      "en": "Less Microfiber",
      "nl": "Minder microvezels"
    },
    "A0": {
      "en": "15' Quick Wash",
      "nl": "15' Snelle was"
    },
    "A1": {
      "en": "Normal",
      "nl": "Normaal"
    },
    "A7": {
      "en": "Product Care",
      "nl": "Productverzorging"
    },
    "A8": {
      "en": "Time Dry",
      "nl": "Tijdprogramma"
    },
    "A9": {
      "en": "Tide Pod Cold",
      "nl": "Tide Pod koud"
    },
    "AA": {
      "en": "Air Fluff",
      "nl": "Luchtdrogen"
    },
    "AD": {
      "en": "AI OptiWash+Dry",
      "nl": "AI OptiWash+drogen"
    },
    "B0": {
      "en": "Mixed Load",
      "nl": "Gemengde was"
    }
  }
};
