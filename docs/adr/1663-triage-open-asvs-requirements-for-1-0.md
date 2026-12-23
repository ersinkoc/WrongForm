# ADR 1663 — Açık ASVS gereksinimlerini 1.0 için ayır

Durum: Kabul edildi

## Bağlam

ASVS envanterinde 75 gereksinim açık. Aday raporu sayıyı ve kimlikleri gösterir, ancak hangilerinin 1.0'ı engellediği kararlaştırılmadı. Risk kabulü insan onayı gerektirir.

## Karar

Proje sahibi aşağıdaki ayrımı 2026-12-23'te onayladı.

1. **1.0 öncesi kanıt taraması (33).** Birinci parti kodda denetim var, kalan yüzeyler incelenmedi: 1.1.1, 1.2.4, 1.2.5, 1.2.7, 1.2.9, 1.3.1, 1.3.2, 1.3.3, 1.3.4, 1.3.6, 1.3.7, 1.3.10, 1.4.2, 1.5.2, 2.3.2, 3.5.3, 3.7.2, 4.1.1, 11.5.1, 14.2.1, 14.2.2, 14.2.3, 14.2.4, 14.3.1, 15.2.2, 15.3.1, 15.3.2, 15.3.3, 15.3.5, 15.3.6, 15.3.7, 16.3.3, 16.5.2.
2. **Ürün veya güvenlik modeli kararı (17).** Gereksinimler: 3.3.1, 3.3.3, 3.5.4, 5.2.2, 5.4.3, 6.2.4, 6.2.12, 6.3.3, 6.4.4, 7.4.5, 11.2.2, 11.2.3, 11.4.2, 12.3.1, 12.3.3, 14.3.3, 16.4.3.
3. **Kurulum sahibi veya üst bileşen sorumluluğu (25).** 1.0 için belgelenmiş kalan risk olarak kabul edildi: 1.4.1, 1.4.3, 4.2.1, 4.4.1, 9.2.4, 11.1.1, 11.2.1, 11.3.1, 11.4.1, 11.4.4, 11.6.1, 12.2.2, 13.2.1, 13.2.2, 13.2.3, 13.2.4, 13.2.5, 13.3.1, 13.3.2, 13.4.2, 14.1.1, 14.1.2, 15.2.1, 15.3.4, 16.2.2.

İkinci grupta 6.2.4 (yaygın parola listesi), 6.4.4 (tüm etkenleri kaybeden hesabın kurtarılması) ve 7.4.5 (kurulum genelinde oturum kapatma) 1.0 öncesinde uygulanır. Kalan 14 gereksinim proje sahibine tek tek sorulur; karar verilene kadar kabul edilmiş sayılmaz.

## Sonuçlar

- Kabul edilen maddeler ASVS'yi karşılamış sayılmaz; raporda açık olarak görünmeyi sürdürür.
- Tarama gerçek bir kusur bulursa madde düzeltilmeden kapanmaz.
