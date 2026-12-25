
// ============================================
// MEDICONNECT AI - HOSPITAL KNOWLEDGE BASE
// ============================================

const hospitalData = {
  hospital: {
    name: null,
    address: null,
    contactNumber: null,
    openingHours: null,
  },

  departments: [],
  doctors: [],

  appointmentInformation: {
    bookingAvailable: null,
    cancellationAvailable: null,
    reschedulingAvailable: null,
  },

  faqs: [
    {
      keywords: ['book appointment', 'appointment booking'],
      answer:
        'I can guide you through the appointment process. Which department would you like to visit?',
    },
    {
      keywords: ['registration', 'register', 'new patient'],
      answer:
        'I can guide you through patient registration. Would you like help with the registration process?',
    },
    {
      keywords: ['cancel appointment', 'appointment cancellation'],
      answer:
        'I can explain the cancellation process, but the hospital booking system must confirm any cancellation.',
    },
    {
      keywords: ['reschedule appointment', 'change appointment'],
      answer:
        'I can guide you through rescheduling. Any change must be confirmed by the hospital booking system.',
    },
    {
      keywords: ['hospital address', 'hospital location'],
      answer:
        'I do not have a verified hospital address yet. Please contact hospital reception to confirm the location.',
    },
    {
      keywords: ['hospital timings', 'opening hours', 'closing time'],
      answer:
        'I do not have verified hospital opening hours yet. Please contact hospital reception to confirm the timings.',
    },
    {
      keywords: ['doctor fees', 'consultation fees', 'consultation charges'],
      answer:
        'I do not have verified consultation fees yet. Please contact hospital reception for the latest charges.',
    },
    {
      keywords: ['available doctors', 'list of doctors'],
      answer:
        'I cannot confirm available doctors until verified hospital information is provided.',
    },
    {
      keywords: ['hospital departments', 'available departments'],
      answer:
        'I cannot confirm the hospital departments until verified department information is provided.',
    },
  ],
};

function getHospitalDetails() {
  return hospitalData;
}

function findHospitalFAQ(message) {
  if (typeof message !== 'string' || !message.trim()) {
    return null;
  }

  const normalizedMessage = message
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  for (const faq of hospitalData.faqs) {
    const match = faq.keywords.some((keyword) =>
      normalizedMessage.includes(keyword.toLowerCase())
    );

    if (match) {
      return faq.answer;
    }
  }

  return null;
}

module.exports = {
  hospitalData,
  getHospitalDetails,
  findHospitalFAQ,
};
