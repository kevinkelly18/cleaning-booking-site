/*
 * One-page quote and invoice PDF. Uses the vendored jsPDF build.
 * Totals come from BillingMoney / the snapshot, never a second formula.
 * The business block shows Langley, BC only. No street address.
 * Tax line and tax number are omitted when tax is off.
 */
(function (root) {
  const Money = root.BillingMoney;
  const Docs = root.BillingDocs;

  function hexRgb(hex) {
    const h = String(hex || "#1d6b45").replace("#", "");
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }

  function money(cents) {
    return Money.formatCad(cents || 0);
  }

  function addressLines(addr) {
    if (!addr) return [];
    return [addr.label, addr.line1, addr.line2, addr.city].filter(Boolean);
  }

  async function logoDataUrl(path) {
    try {
      const res = await fetch(path || "favicon.svg");
      const svg = await res.text();
      const blob = new Blob([svg], { type: "image/svg+xml" });
      const url = URL.createObjectURL(blob);
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = url;
      });
      const canvas = document.createElement("canvas");
      canvas.width = 128;
      canvas.height = 128;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0, 128, 128);
      URL.revokeObjectURL(url);
      return canvas.toDataURL("image/png");
    } catch (e) {
      return null;
    }
  }

  async function buildPdf(doc, settings) {
    const snap = doc.snapshot || Docs.buildSnapshot(doc, settings, Money);
    const jsPDF = root.jspdf && root.jspdf.jsPDF;
    if (!jsPDF) throw new Error("PDF library is not loaded");
    const pdf = new jsPDF({ unit: "pt", format: "letter" });
    const accent = hexRgb((snap.business.brandColors && snap.business.brandColors.accent) || "#1d6b45");
    const pageW = 612;
    let y = 48;

    const logo = await logoDataUrl(snap.business.logoPath);
    if (logo) pdf.addImage(logo, "PNG", 48, 36, 36, 36);

    pdf.setTextColor(accent[0], accent[1], accent[2]);
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(18);
    pdf.text(snap.business.businessName || "Kristally Klean", 96, 52);
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(10);
    pdf.setTextColor(40, 50, 48);
    pdf.text(snap.business.locationLine || "Langley, BC", 96, 68);
    pdf.text((snap.business.phone || "604-928-5845") + "  " + (snap.business.email || "krista0509@hotmail.com"), 96, 82);

    const kind = (doc.kind === "invoice" || snap.kind === "invoice") ? "Invoice" : "Quote";
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(16);
    pdf.setTextColor(accent[0], accent[1], accent[2]);
    pdf.text(kind, pageW - 48, 52, { align: "right" });
    pdf.setFontSize(11);
    pdf.setTextColor(40, 50, 48);
    pdf.text(snap.number || doc.number || "Draft", pageW - 48, 68, { align: "right" });
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(11);
    pdf.setTextColor(accent[0], accent[1], accent[2]);
    pdf.text(Docs.cleanTypeLabel(snap.cleanType || doc.cleanType), pageW - 48, 86, { align: "right" });
    pdf.text(Docs.cleanLevelLabel(snap.cleanLevel || doc.cleanLevel), pageW - 48, 100, { align: "right" });

    y = 118;
    pdf.setDrawColor(accent[0], accent[1], accent[2]);
    pdf.setLineWidth(1.5);
    pdf.line(48, y, pageW - 48, y);
    y += 22;

    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(11);
    pdf.text("Bill to", 48, y);
    pdf.setFont("helvetica", "normal");
    y += 16;
    pdf.text(snap.customer.name || "", 48, y);
    y += 14;
    addressLines(snap.serviceAddress).forEach(line => {
      pdf.text(String(line), 48, y);
      y += 14;
    });
    if (snap.customer.phone) { pdf.text(snap.customer.phone, 48, y); y += 14; }
    if (snap.customer.email) { pdf.text(snap.customer.email, 48, y); y += 14; }

    let metaY = 140;
    pdf.setFont("helvetica", "bold");
    pdf.text("Date", 360, metaY);
    pdf.setFont("helvetica", "normal");
    pdf.text(snap.issueDate || doc.issueDate || "", 430, metaY);
    metaY += 16;
    if (kind === "Quote") {
      pdf.setFont("helvetica", "bold");
      pdf.text("Valid until", 360, metaY);
      pdf.setFont("helvetica", "normal");
      pdf.text(snap.expiryDate || doc.expiryDate || "", 430, metaY);
    } else {
      pdf.setFont("helvetica", "bold");
      pdf.text("Due", 360, metaY);
      pdf.setFont("helvetica", "normal");
      pdf.text(snap.dueDate || doc.dueDate || "", 430, metaY);
      metaY += 16;
      pdf.setFont("helvetica", "bold");
      pdf.text("Service date", 360, metaY);
      pdf.setFont("helvetica", "normal");
      pdf.text(snap.serviceDate || doc.serviceDate || "", 430, metaY);
    }

    y = Math.max(y, metaY) + 20;
    pdf.setFillColor(accent[0], accent[1], accent[2]);
    pdf.rect(48, y, pageW - 96, 20, "F");
    pdf.setTextColor(255, 255, 255);
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(9);
    pdf.text("Description", 54, y + 14);
    pdf.text("Hours", 340, y + 14);
    pdf.text("Rate", 400, y + 14);
    pdf.text("Amount", pageW - 54, y + 14, { align: "right" });
    y += 28;
    pdf.setTextColor(40, 50, 48);
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(10);

    (snap.lines || []).forEach(line => {
      const desc = String(line.description || "");
      pdf.text(desc.slice(0, 52), 54, y);
      pdf.text(String(line.qty ?? ""), 340, y);
      pdf.text(money(line.rateCents), 400, y);
      pdf.text(money(line.amountCents), pageW - 54, y, { align: "right" });
      y += 16;
    });

    y += 8;
    pdf.line(340, y, pageW - 48, y);
    y += 18;
    const totals = snap.totals || {};
    if (totals.taxEnabled) {
      pdf.text("Subtotal", 360, y);
      pdf.text(money(totals.subtotalCents), pageW - 54, y, { align: "right" });
      y += 16;
      const label = (totals.taxName || "Tax") + " (" + ((totals.taxRateBps || 0) / 100) + "%)";
      pdf.text(label, 360, y);
      pdf.text(money(totals.taxCents), pageW - 54, y, { align: "right" });
      y += 16;
    }
    pdf.setFont("helvetica", "bold");
    pdf.text("Total", 360, y);
    pdf.text(money(totals.totalCents), pageW - 54, y, { align: "right" });
    y += 16;
    if (kind === "Invoice") {
      const paid = Number(doc.amountPaidCents) || 0;
      const balance = doc.balanceCents != null ? Number(doc.balanceCents) : Math.max(0, (totals.totalCents || 0) - paid);
      pdf.setFont("helvetica", "normal");
      pdf.text("Paid", 360, y);
      pdf.text(money(paid), pageW - 54, y, { align: "right" });
      y += 16;
      pdf.setFont("helvetica", "bold");
      pdf.text("Balance due", 360, y);
      pdf.text(money(balance), pageW - 54, y, { align: "right" });
      y += 18;
      if (doc.status === "paid" || balance === 0 && paid > 0) {
        pdf.setTextColor(23, 121, 74);
        pdf.setFontSize(16);
        pdf.text("PAID", 48, y);
        pdf.setTextColor(40, 50, 48);
        pdf.setFontSize(10);
        y += 18;
        const payments = doc.payments || [];
        if (payments.length) {
          pdf.setFont("helvetica", "bold");
          pdf.text("Payments received", 48, y);
          y += 14;
          pdf.setFont("helvetica", "normal");
          payments.forEach(p => {
            const line = (p.date || "") + "  " + Docs.methodLabel(p.method) + "  " + money(p.amountCents || 0);
            pdf.text(line, 48, y);
            y += 14;
          });
        }
      }
    }
    y += 12;

    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(11);
    pdf.text("Payment", 48, y);
    y += 16;
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(10);
    const pay = pdf.splitTextToSize(snap.paymentInstructions || "Please pay by e-transfer to krista0509@hotmail.com, or by cash or cheque.", 500);
    pdf.text(pay, 48, y);
    y += pay.length * 13 + 10;
    pdf.setFont("helvetica", "bold");
    pdf.text("Terms", 48, y);
    y += 16;
    pdf.setFont("helvetica", "normal");
    pdf.text(snap.terms || "Due on receipt", 48, y);
    y += 18;
    if (snap.notes) {
      pdf.setFont("helvetica", "bold");
      pdf.text("Notes", 48, y);
      y += 16;
      pdf.setFont("helvetica", "normal");
      const notes = pdf.splitTextToSize(String(snap.notes), 500);
      pdf.text(notes, 48, y);
    }

    return pdf.output("blob");
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  async function shareOrDownload(doc, settings) {
    const blob = await buildPdf(doc, settings);
    const kind = doc.kind === "invoice" ? "Invoice" : "Quote";
    const filename = (doc.number || kind) + ".pdf";
    const file = new File([blob], filename, { type: "application/pdf" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({
        files: [file],
        title: kind + " " + (doc.number || ""),
        text: kind + " from Kristally Klean",
      });
      return "shared";
    }
    downloadBlob(blob, filename);
    const email = doc.customerEmail || (doc.snapshot && doc.snapshot.customer && doc.snapshot.customer.email) || "";
    if (email) {
      const subject = encodeURIComponent(kind + " " + (doc.number || "") + " from Kristally Klean");
      const body = encodeURIComponent("Hello,\n\nPlease find " + kind.toLowerCase() + " " + (doc.number || "") + " attached.\n\nKristally Klean\nLangley, BC\n604-928-5845\n");
      window.location.href = "mailto:" + email + "?subject=" + subject + "&body=" + body;
    }
    return "downloaded";
  }

  const api = { buildPdf, shareOrDownload, downloadBlob };
  root.BillingPdf = api;
})(this);
