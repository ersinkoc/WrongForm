# ADR 0486 — Baskıda tekrar tablosu

Durum: Kabul edildi

## Bağlam

Tekrar grupları tablo veya kart düzeni tanımlar. Yanıt içindeki koşullar her satırda farklı çocukları gösterebilir.

## Karar

Tablo doğrudan çocukları yayın şemasındaki sırayla sütunlara yerleştirir. Her hücre mevcut örneğin kural durumuna göre basılır. En az bir basılabilir hücresi olan sütun görünür. Aynı satırda basılamayan hücrenin yeri boş kalır. `showEmpty` etkin boş alanları da tablonun düzenine dahil eder. Bölümler ve iç tekrarlar hücre içinde kendi düzenini korur. Numaralı bloklar kart görünümünde kullanılır.

## Sonuçlar

PDF satırları aynı başlıklarla hizalanır, tablo başlığı baskıda yeni sayfada tekrarlanabilir. Satıra özel koşullar ve hassas alan işaretleri çıktıda uygulanır.
