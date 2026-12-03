# ADR 0413 — Dataset içe aktarma biçimleri

Durum: Kabul edildi

## Bağlam

CSV hücreleri metindir ve JSON tipli değer taşıyabilir. Her iki biçimin aynı kolon tanımına ve satır anahtarına uyması gerekir.

## Karar

UTF-8 CSV ilk satırda benzersiz kolon anahtarlarını taşır. [RFC 4180](https://www.rfc-editor.org/rfc/rfc4180.html#section-2) alıntı kuralları, CRLF ve LF satır sonu ve isteğe bağlı BOM desteklenir. JSON bir nesne dizisidir. Bilinmeyen kolon reddedilir.

CSV sayıları sonlu ondalık biçimde, boolean değerleri `true` veya `false`, tarihleri geçerli `YYYY-MM-DD` olarak okur. Metin değerleri korunur. Boş tipli CSV hücresi ve eksik ya da null JSON hücresi null olur. Satır anahtarı boş olamaz ve dosyada tekildir.

## Sonuçlar

Ayrıştırıcı satırları sırayla üretir. Satır numarası ve kolon bilgisi doğrulama hatasına eklenir. Satır değerleri hataya veya denetim olayına yazılmaz.
