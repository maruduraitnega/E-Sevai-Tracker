(function (ES) {
  function extractPhoneNumbers(rawMobile) {
    if (!rawMobile) return [];
    return String(rawMobile)
      .split(/[/,;]+/)
      .map((part) => part.replace(/\D/g, ''))
      .filter((digits) => digits.length >= 9)
      .map((digits) => {
        const clean10 = digits.length > 10 ? digits.slice(-10) : digits;
        return {
          display: clean10,
          tel: `+91${clean10}`,
          wa: `91${clean10}`
        };
      });
  }

  function buildWhatsAppMessage(entry, settings) {
    const template =
      settings.whatsappTemplate ||
      'Vanakkam {name}, your E-Sevai application ({service}, App No: {appNo}) status is: {status}. Total Fee: ₹{totalFee}. {remarks} - {centre}';

    const statusText =
      entry.docReceived === 'Yes'
        ? 'Ready / Document Received'
        : entry.docReceived === 'No'
        ? 'Rejected / Cancelled'
        : 'Pending';

    const remarksPart = entry.remarksDetail || entry.remarks || '';

    return template
      .replaceAll('{name}', entry.customerName || 'Customer')
      .replaceAll('{service}', entry.serviceDetails || 'E-Sevai Service')
      .replaceAll('{appNo}', entry.applicationNumber || 'N/A')
      .replaceAll('{status}', statusText)
      .replaceAll('{totalFee}', String(entry.totalFee ?? 0))
      .replaceAll('{remarks}', remarksPart)
      .replaceAll('{centre}', `${settings.centreName} (${settings.centreCode})`)
      .replace(/\s{2,}/g, ' ')
      .trim();
  }

  function getWhatsAppUrl(waPhone, message) {
    return `https://wa.me/${waPhone}?text=${encodeURIComponent(message)}`;
  }

  function getTelUrl(telPhone) {
    return `tel:${telPhone}`;
  }

  ES.contact = {
    extractPhoneNumbers,
    buildWhatsAppMessage,
    getWhatsAppUrl,
    getTelUrl
  };
})(window.ESevai = window.ESevai || {});
