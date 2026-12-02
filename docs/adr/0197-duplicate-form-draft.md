# 0197 — Kayıtlı form taslağından kopya oluştur

Durum: Kabul edildi

## Bağlam

Form sahibi mevcut alanları ve kuralları başka bir çalışma alanında yeniden kullanabilir.

## Karar

- Form ayrıntısındaki çoğaltma eylemi bir ad ve yetkili hedef çalışma alanı seçer. İlk ad mevcut formdan önerilir.
- Sunucu kaynak taslağı mevcut okuma kapsamıyla yükler ve hedefte `forms:create` doğrular. Kopya yeni form kimliği ve slug ile sıfır revizyonda oluşturulur. İlk başarılı işlem makbuzu tekrar okunabilir.
- Kopya bildirimi erişim iznine göre yeni form bağlantısını sunar.

## Sonuçlar

Şema içeriği bir başlangıç noktası olarak ayrı bir form kaydında kullanılır.
