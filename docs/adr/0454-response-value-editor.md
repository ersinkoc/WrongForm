# ADR 0454 — Yayın alanlarını yanıt çekmecesinde düzenleme

Durum: Kabul edildi

## Bağlam

Yönetim kullanıcısı, yanıt değerlerini formun yayımlanmış alan bileşenleriyle düzenler. Özgün alanlar, kurallar ve çalışma zamanı bileşenleri yönetim çekmecesinde birlikte açılmalıdır.

## Karar

Düzenleme bağlamı ucu aynı çalışma alanında yanıt okuma ve düzenleme iznini arar. Yanıtı, özgün yayını, doldurma bağlamını, kilitli anahtarları, o yayının istemci bundle listesini ve güncel `ETag` değerini döndürür. Doldurma bağlamı, runtime açılışında kullanılan başlangıç verilerini taşır.

Çekmece aynı form renderer'ını düzenleme kipinde açar. Kilitli, dosya ve dinamik seçenek alanlarının mevcut değeri salt okunur gösterilir. Kaydetme güncel revizyonu kullanır ve sunucudan gelen alan hatalarını ilgili denetime yerleştirir.

## Sonuçlar

Başarılı kayıt yanıtı ve geçmişi yeniler. Dinamik seçeneklerin düzenleme yetkilendirmesi ayrı görevde tamamlanır.
