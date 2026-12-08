# ADR 0787 — Akıştan uygulama içi bildirim

Durum: Kabul edildi

## Bağlam

Bir akış, yeni görev açmadan uygun ekip üyelerine bir yanıtı incelemeleri için bildirim verebilmelidir.

## Karar

Bildirim adımının uygulama içi kanalı, kaynak çalışma alanının etkin yanıt okuyucularını çözer. Açık kanal tercihi olan alıcıya sabit içerikli bir bildirim ve yetkili yanıt bağlantısı verir. Bildirim ve adım sonucu aynı işlemde yazılır.

## Sonuçlar

Bildirim yalnız form, yanıt ve çalışma kimliklerini taşır. Görev, kişisel alan değeri ve dış çağrı oluşturmaz. Aynı çalıştırma ve token ikinci bildirime dönüşmez.
