# ADR 0934 — Outbox'ın çevrimiçi bölümlere taşınması

Durum: Kabul edildi

## Bağlam

Outbox hem kuruluş hem platform olayları taşır. Gönderici, bekleyen satırları okur ve teslim zamanını günceller. Bu değişiklikler bir kopyanın hazırlanması sırasında devam eder.

## Karar

`core.outbox_next` zaman dilimi UTC olan aylara göre özel bir gölge tablo olur. Yeni olay, teslim işareti, diğer güncellemeler ve satırın kaldırılması aynı veritabanı işlemiyle yansıtılır. Fiziksel anahtar `(id, occurred_at)`, küresel kimlik dizini `core.outbox_event_keys` olur. Eski satırlar sınırlı işlemlerle kopyalanır. Kesimden önce iki kopyanın satır, kimlik ve teslim durumu eşliği doğrulanır. Geçici varsayılan bölüm boş olmalıdır.

## Sonuçlar

Uygulama yalnız etkin tabloya erişir. Kesim, kısa kilit bütçesiyle kaynak tabloyu değiştirir. Eski tablo özel kopya olarak yeni değişiklikleri almaya devam eder. Tablo verileri ve olay geçmişi korunur.
