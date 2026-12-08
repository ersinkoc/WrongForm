# ADR 0976 — Özel veritabanı taşımasının tablo kataloğu

Durum: Kabul edildi

## Bağlam

Migration kayıtlarının eşitliği, etkin tabloların taşıma kapsamını veya birincil kimlik tablolarına bağımlılıklarını tek başına göstermez.

## Karar

Taşıma kataloğu canlı kuruluş verisini, birincil kayıtları ve bölümleme bakım tablolarını açıkça ayırır. PostgreSQL kataloğundan yalnız fiziksel tabloların mantıksal kökleri ve yabancı anahtar hedefleri okunur. Bilinmeyen çekirdek tablo değerlendirme gerektirir. Eklenti tablolarında ve canlı kuruluş verisinde metin `tenant_id` ile etkin ve zorunlu `tenant_isolation` RLS politikası aranır.

Katalog kaynak ve hedefin aynı canlı taşıma tablolarına ve aynı yabancı anahtar hedeflerine sahip olmasını denetler. Bölüm sayısı ve bakım gölgeleri eşitlik hesabına girmez. Kimlik doğrulama, üyelik, kurulum envanteri ve denetim zinciri birincildir. Eklenti sırları birincil kalır. Kuyruk şeması bu kataloğun dışında kalır.

## Sonuçlar

Envanter salt okunur hazırlık denetimidir. Kuruluş verisi taşıyan gelecekteki kopyalama işlemi yalnız seçilen kuruluşun tam kimliğiyle eşleşen satırları ve onaylı tablo kapsamını kullanır.
