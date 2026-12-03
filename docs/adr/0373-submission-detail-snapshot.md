# ADR 0373 — Yanıtın yayın görüntüsü ve olayları

Durum: Kabul edildi

## Bağlam

Bir form tekrar yayımlandığında gelen yanıtın alanları ve bağlamı gönderim anındaki yayından okunur. Yanıta atanmış özel ekler kendi durumlarını korur.

## Karar

Yanıt ayrıntısı etkin çalışma alanında `submissions:read` arar. Yanıt, form ve sürüm aynı tenant üzerinden birleştirilir. Değerler, metadata, sabit şema, eklenti kilidi ve sahipliği yanıt olan ekler dönülür. Ek özetinde kimlik, ad, MIME, boyut ve tarama durumu bulunur. İndirme ve önizleme ayrı imzalı bağlantı ucundan yürür.

Zaman çizelgesi en yeni olaydan başlar ve aynı yanıt kimliğine bağlı imleç kullanır. Eşit zamanlar olay kimliğiyle sıralanır. Olay sayfası yanıtın ayrıntısına gömülür.

## Sonuçlar

Yayımlanmış form değişiklikleri önceki yanıtın okunmasını etkilemez. Geçmiş ve dosya durumları kuruluş kapsamıyla okunur.
