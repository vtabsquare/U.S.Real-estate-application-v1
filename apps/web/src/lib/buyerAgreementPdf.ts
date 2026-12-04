import { jsPDF } from "jspdf";

export const BUYER_TERMS_AND_CONDITIONS: string[] = [
  "1. Financial Qualification & Accuracy: I certify that the occupation and annual salary information provided during registration are true, complete, and accurate to the best of my knowledge.",
  "2. Binding Auction Participation: All bids submitted in VeritasEstate live or scheduled auctions constitute binding offers to purchase the subject property subject to seller acceptance and platform rules.",
  "3. Proof of Funds & Closing Compliance: Upon winning an auction or having a bid accepted, I agree to complete identity verification, proof-of-funds submission, and closing milestones within the specified timelines.",
  "4. Platform Governance & Audit Logging: I acknowledge that all bidding activity, terms acceptance, and electronic signatures are recorded in VeritasEstate's compliance audit log.",
  "5. Electronic Signature Consent: By signing electronically below, I agree that my electronic signature carries the same legal force and effect as a handwritten signature.",
];

export interface BuyerAgreementPdfParams {
  displayName: string;
  email: string;
  address?: string;
  occupation: string;
  annualSalaryUsd: number;
  signatureDataUrl: string;
  acceptedAt?: Date;
}

export function generateAndDownloadBuyerAgreementPdf({
  displayName,
  email,
  address,
  occupation,
  annualSalaryUsd,
  signatureDataUrl,
  acceptedAt = new Date(),
}: BuyerAgreementPdfParams): string {
  const doc = new jsPDF({ orientation: "portrait", unit: "pt", format: "letter" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 48;
  const contentWidth = pageWidth - margin * 2;

  // Header band
  doc.setFillColor(91, 33, 182); // #5b21b6 purple
  doc.rect(0, 0, pageWidth, 84, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.text("VeritasEstate", margin, 36);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10.5);
  doc.text("Buyer Registration & Terms Acceptance Agreement", margin, 58);

  let y = 114;

  // Buyer details card
  doc.setDrawColor(221, 214, 254);
  doc.setFillColor(245, 243, 255);
  doc.roundedRect(margin, y, contentWidth, 108, 6, 6, "FD");

  doc.setTextColor(59, 7, 100);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.text("BUYER PROFILE & FINANCIAL DECLARATION", margin + 14, y + 22);

  doc.setTextColor(30, 41, 59);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  const formattedSalary = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(annualSalaryUsd);

  doc.text(`Full Name: ${displayName}`, margin + 14, y + 44);
  doc.text(`Email Address: ${email}`, margin + 14, y + 60);
  doc.text(`Address: ${address || "On File"}`, margin + 14, y + 76);
  doc.text(`Occupation: ${occupation}`, margin + 14, y + 92);
  doc.text(`Annual Salary: ${formattedSalary}`, margin + 270, y + 92);
  doc.text(`Accepted On: ${acceptedAt.toISOString()}`, margin + 270, y + 44);

  y += 136;

  // Terms and Conditions
  doc.setTextColor(59, 7, 100);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.text("Terms & Conditions", margin, y);
  y += 18;

  doc.setTextColor(51, 65, 85);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.8);

  for (const clause of BUYER_TERMS_AND_CONDITIONS) {
    const lines = doc.splitTextToSize(clause, contentWidth) as string[];
    doc.text(lines, margin, y);
    y += lines.length * 13 + 8;
  }

  y += 14;

  // E-Signature block
  doc.setDrawColor(167, 139, 250);
  doc.line(margin, y, pageWidth - margin, y);
  y += 20;

  doc.setTextColor(59, 7, 100);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.text("Buyer Electronic Signature", margin, y);
  y += 10;

  if (signatureDataUrl.startsWith("data:image/")) {
    doc.setDrawColor(203, 213, 225);
    doc.rect(margin, y, 220, 68);
    doc.addImage(signatureDataUrl, "PNG", margin + 4, y + 4, 212, 60);
    y += 82;
  } else {
    doc.setFont("times", "italic");
    doc.setFontSize(16);
    doc.text(displayName, margin, y + 26);
    y += 42;
  }

  doc.setTextColor(100, 116, 139);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.text(
    `Signed electronically by ${displayName} (${email}) on ${acceptedAt.toLocaleString()}.`,
    margin,
    y
  );

  const safeSlug = displayName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "buyer";
  const filename = `VeritasEstate-Buyer-Terms-${safeSlug}.pdf`;
  doc.save(filename);
  return filename;
}
