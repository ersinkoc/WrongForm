# ADR 0756 — Açık görevi zamanında eskale et

Durum: Kabul edildi

## Bağlam

Bir görev, yapılandırılmış sürede karar gelmezse başka bir üyenin veya rolün dikkatine geçebilir.

## Karar

Eskalasyon zamanı token girişinden hesaplanır ve görevin SLA takvimini izler. Zamanlayıcı, kapanmamış ve süresi dolmamış görevi aynı çalıştırma kilidi altında işler. `add` ek bir görev açar. `reassign` önceki görevi eskale durumuna geçirir. Yeni görevler aynı bitiş zamanını ve hatırlatma ayarlarını taşır. Bir göreve ikinci eskalasyon zinciri kurulmaz.

## Sonuçlar

Yalnız güncel uygun hedefler görev alır. Uygun hedef yoksa mevcut görev işlenebilir kalır. Önceki görevlerin kararları ve kayıtları korunur.
