import type { IndustryConfig } from './industry.js';

export const restoration: IndustryConfig = {
  "industry": "restoration",
  "product": "Restoration Plus",
  "business": {
    "name": "Gulf Coast Restoration (demo)",
    "timezone": "America/Chicago",
    "phone_display": "(202) 555-0120",
    "hours": {
      "open": "00:00",
      "close": "23:59",
      "days": [
        0,
        1,
        2,
        3,
        4,
        5,
        6
      ]
    }
  },
  "service_area": {
    "states": [
      "TX",
      "Texas"
    ],
    "zip_prefixes": [
      "770",
      "773",
      "774",
      "775",
      "776"
    ]
  },
  "service_categories": [
    "Water Damage",
    "Fire Damage",
    "Mold",
    "Storm Cleanup",
    "Sewage"
  ],
  "emergency_keywords": [
    "flooding",
    "standing water",
    "sewage backup",
    "fire",
    "smoke",
    "electrical",
    "gas"
  ],
  "high_priority_keywords": [
    "burst pipe",
    "water damage",
    "mold",
    "ceiling stain",
    "wet carpet"
  ],
  "spam_keywords": [
    "extended warranty",
    "seo services",
    "press 1",
    "crypto"
  ],
  "escalation": {
    "ack_timeout_seconds": 180,
    "channels": [
      "email",
      "dashboard"
    ],
    "fallback": "callback_queue"
  },
  "booking": {
    "slot_labels": [
      "ASAP",
      "Morning",
      "Afternoon"
    ],
    "requires_operator_confirmation": true
  },
  "crm": {
    "pipeline": "default",
    "dealstage": "appointmentscheduled",
    "property_map": {
      "customer.first_name": "firstname",
      "customer.last_name": "lastname",
      "customer.email": "email",
      "customer.phone": "phone",
      "customer.city": "city",
      "customer.state": "state",
      "customer.zip_code": "zip",
      "service.category": "service_category",
      "service.urgency": "service_urgency",
      "event_id": "hvacplus_source_event_id"
    }
  },
  "voice": {
    "greeting": "Thanks for calling Gulf Coast Restoration. I'm the virtual assistant. Is anyone in danger right now?",
    "safety_script": "If water is near outlets or you smell gas or smoke, leave the property and call 911 from a safe place. I am alerting our on-call team."
  }
};
