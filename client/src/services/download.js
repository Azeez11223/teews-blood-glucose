import api from "./api";

const types = { pdf: "application/pdf", csv: "text/csv", png: "image/png", jpg: "image/jpeg" };

function attachmentName(disposition) {
  const encoded = disposition?.match(/filename\*=UTF-8''([^;]+)/i);
  if (encoded) return decodeURIComponent(encoded[1]);
  return disposition?.match(/filename="?([^";]+)"?/i)?.[1];
}

export default async function downloadFile(url, format, signal) {
  const { data, headers } = await api.get(url, { responseType: "blob", signal });
  if (signal.aborted) return;
  const filename = attachmentName(headers["content-disposition"]);
  if (data.type.split(";")[0] !== types[format] || !filename?.endsWith(`.${format}`)) throw new Error("Unexpected file format");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(data);
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
