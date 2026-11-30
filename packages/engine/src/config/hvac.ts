import type { IndustryConfig } from './industry.js';

export const hvac: IndustryConfig = {
  "industry": "hvac",
  "product": "HVAC Plus",
  "business": {
    "name": "Texas Comfort HVAC",
    "timezone": "America/Chicago",
    "phone_display": "(202) 555-0100",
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
      "770",
      "771",
      "772",
      "773",
      "774",
      "775"
    ]
  },
  "service_categories": [
    "AC Repair",
    "Heating Repair",
    "Installation",
    "Maintenance",
    "Indoor Air Quality",
    "Ductwork",
    "Thermostat"
  ],
  "emergency_keywords": [
    "gas leak",
    "smell gas",
    "smells like gas",
    "carbon monoxide",
    "co alarm",
    "co detector",
    "smoke",
    "fire",
    "sparking",
    "burning smell",
    "electrical burning"
  ],
  "high_priority_keywords": [
    "not cooling",
    "no cooling",
    "no heat",
    "not heating",
    "no air",
    "stopped working",
    "water leaking",
    "frozen coil",
    "elderly",
    "infant",
    "baby"
  ],
  "spam_keywords": [
    "extended warranty",
    "seo services",
    "google listing",
    "press 1",
    "crypto"
  ],
  "escalation": {
    "ack_timeout_seconds": 300,
    "channels": [
      "email",
      "dashboard"
    ],
    "fallback": "callback_queue"
  },
  "booking": {
    "slot_labels": [
      "Morning",
      "Afternoon",
      "Evening"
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
    "greeting": "Thank you for calling Texas Comfort HVAC. I'm the virtual assistant. How can I help you today?",
    "safety_script": "If you smell gas or a carbon monoxide alarm is sounding, leave the building now and call 911 or your gas utility from outside. I am alerting our on-call team."
  }
};
