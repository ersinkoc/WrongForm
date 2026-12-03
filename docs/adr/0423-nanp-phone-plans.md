# ADR 0423 — Ortak +1 telefon planındaki bölgeler

Durum: Kabul edildi

## Bağlam

Kuzey Amerika numaralandırma planı birden fazla ülke ve bölgeyi `+1` altında toplar. Form sahibi belirli bir bölgenin telefon biçimini seçebilmeli.

## Karar

Çağrı kodu `+1`, ulusal biçim on hanedir. ABD ve Kanada için mevcut `NXX-NXX-XXXX` biçimi korunur. Diğer NANP ülkeleri ve bölgelerinde ilk üç haneyi NANPA'nın yayımladığı etkin bölge kodları sınırlar. Örnekler ayrılmış `555-0100`–`555-0199` aralığını kullanır. [NANPA planı](https://nanpa.com/about), [NANPA bölge kodları](https://www.nanpa.com/resources/area-code-map/territories), [555 örnek numaraları](https://nanpa.com/numbering/555-line-numbers).

## Sonuçlar

Yerel ülke paketi aynı ülkenin varsayılan planını geçersiz kılabilir. Biçim doğrulaması numaranın tahsisini veya erişilebilirliğini sorgulamaz.
