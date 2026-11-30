import type { IndustryConfig } from './industry.js';

export const roofing: IndustryConfig = {
  "industry": "roofing",
  "product": "Roofing Plus",
  "business": {
    "name": "Lone Star Roofing (demo)",
    "timezone": "America/Chicago",
    "phone_display": "(202) 555-0110",
    "hours": {
      "open": "07:00",
      "close": "19:00",
      "days": [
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
      "750",
      "751",
      "752",
      "760",
      "761"
    ]
  },
  "service_categories": [
    "Roof Inspection",
    "Leak Repair",
    "Storm Damage",
    "Replacement",
    "Gutters"
  ],
  "emergency_keywords": [
    "roof collapsed",
    "ceiling collapsed",
    "tree on roof",
    "sparking",
    "fire"
  ],
  "high_priority_keywords": [
    "active leak",
    "water coming in",
    "storm damage",
    "hail",
    "tarp"
  ],
  "spam_keywords": [
    "extended warranty",
    "seo services",
    "press 1",
    "crypto"
  ],
  "escalation": {
    "ack_timeout_seconds": 600,
    "channels": [
      "email",
      "dashboard"
    ],
    "fallback": "callback_queue"
  },
  "booking": {
    "slot_labels": [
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
    "greeting": "Thanks for calling Lone Star Roofing. I'm the virtual assistant. How can I help?",
    "safety_script": "If part of the roof or ceiling has collapsed, move everyone away from that area and call 911 if anyone is hurt. I am alerting our on-call team."
  }
};
