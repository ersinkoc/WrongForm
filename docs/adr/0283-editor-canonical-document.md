# ADR 0283 — Düzenleyicinin kanonik çalışma zamanı belgesi

Durum: Kabul edildi

## Bağlam

Düzenleyici, form ayrıntısı belgesi üzerinden istemci yönlendirmesiyle açıldığında mevcut HTML çalışma zamanı eklentilerini içermeyebilir. Önceki kurtarma ekranı yükleme hatalarının hangi adımda oluştuğunu göstermiyordu.

## Karar

Düzenleyici çalışma zamanı haritasını kendi form adresinin güncel HTML yanıtından alır. Uygulama paketi, eklenti, form bilgisi, taslak veya gösterim hatası güvenli yerelleştirilmiş bir açıklamayla karşılanır.

## Sonuçlar

Tam sayfa ve istemci yönlendirmesi aynı yetkili eklenti haritasını kullanır. Yeniden açma, kaydedilmiş taslağı güncel belgeyle yükler.
