# ADR 0274 — Eklentilerde sınırlı HTTP yanıt akışı

Durum: Kabul edildi

## Bağlam

AI sağlayıcılarının olay akışları bağlantı açıkken parça parça işlenir. Eklenti ağ cephesi varsayılan olarak gövdeyi baştan sona okuyordu.

## Karar

`ctx.net.fetch` yanıt gövdesi için açık `stream: true` seçeneği sunar. Taşıma `@oxog/requestkit` ve kernel'in sabit IP bağlantısı üzerinden çalışır. İzin, DNS, yönlendirme, bayt sınırı ve zaman aşımı akışta geçerlidir. Okuyucu, istek veya süre iptali kaynak gövdeyi kapatır.

## Sonuçlar

Sağlayıcı ilk parçayı hemen işler. Mevcut ağ istemcileri varsayılan olarak tamamlanmış gövde alır. Akış okuma hataları çekirdeğin ağ hata kodlarını taşır.
