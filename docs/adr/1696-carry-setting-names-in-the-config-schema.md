# 1696 — Eklenti ayar adlarını yapılandırma şemasında taşı

Durum: Kabul edildi

## Bağlam

Panel, eklenti ayarlarını `baseUrl` gibi özellik adlarıyla gösteriyordu. JSON Schema `title` tek dillidir. Manifeste yeni alan eklemek katı manifest doğrulaması yüzünden eski kurulumlarda eklentiyi reddettirir ve veritabanı kataloğunun değişmesini gerektirir.

## Karar

- Yerelleştirilmiş ad, açıklama ve seçenek adları vld `meta` ile `x-wrongform-label`, `x-wrongform-help` ve `x-wrongform-options` anahtarlarında durur. Form alanı özellikleri aynı önekle zaten panel bilgisi taşır.
- Panel geçersiz metni yok sayar ve `title` değerine, sonra özellik adına döner.
- Panel kodu hiçbir eklentinin ayar adını bilmez.

## Sonuçlar

Eski sürümler bu anahtarları yok sayar ve eklenti çalışmaya devam eder. Veritabanı ve HTTP sözleşmesi değişmez.
