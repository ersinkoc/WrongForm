# ADR 0932 — Outbox olayının bölümden bağımsız kimliği

Durum: Kabul edildi

## Bağlam

Outbox'ta olay kimliği küresel olarak tekildir. Aylık bölümleme, fiziksel tekil anahtarı olay zamanıyla birlikte tanımlar. Kuruluş dışındaki platform olayları da aynı kimlik alanını kullanır.

## Karar

Özel `core.outbox_event_keys` tablosu olay kimliğini, varsa kuruluşunu ve olay zamanını saklar. Outbox ekleme ve kimlik değişiklikleri dizine aynı transaction içinde yansır. Outbox satırı kaldırıldığında kimlik kaydı da aynı transaction'ı izler. Olayın teslim edildiğini işaretleyen güncelleme dizine yazmaz.

## Sonuçlar

Etkin outbox sözleşmesi ve platform olaylarının desteği korunur. Uygulama rolü özel kimlik tablosuna erişmez. Geçmiş satırlar sonraki bakım adımında kısa gruplarla hazırlanabilir.
