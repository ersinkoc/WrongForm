# ADR 0938 — Denetim bölümlerinin kopyalanması ve doğrulanması

Durum: Kabul edildi

## Bağlam

Denetim kaydının etkin tablosu yeni satırları özel aylık kopyaya yansıtır. Eski satırlar kopyalanırken zincir özetleri ve kayıtların eklenme sırası korunmalıdır.

## Karar

Bakım komutu kimlik sırasıyla en fazla 500 satır kopyalar ve imleci aynı işlemde kalıcılaştırır. Kopyada bulunan satır korunur. Bu işlem etkin kayıt veya zincir yazmaz. Doğrulama salt okunur tekrarlanabilir görünümde iki tablonun sütunlarını, özel kimlik dizinini, zincir özetlerini ve varsayılan bölümü karşılaştırır.

## Sonuçlar

Eksik ya da farklı kayıt, bozuk zincir, tamamlanmamış tarama veya dolu varsayılan bölüm geçişe hazırlığı engeller. Komutlar kayıt ayrıntısı yerine durum ve toplam sayıları döndürür. Etkin tabloyu değiştirme ayrı operasyondur.
