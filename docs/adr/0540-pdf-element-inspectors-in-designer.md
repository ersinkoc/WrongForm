# ADR 0540 — PDF öğesi denetimini tasarımcı paletine bağla

Durum: Kabul edildi

## Bağlam

Etkin PDF öğesi, kayıtlı varsayılan özellikleriyle eklenip kendi düzenleme denetimiyle değiştirilebilmeli.

## Karar

Tasarımcı katalogdaki eklentilerin builder girişlerini mevcut import map üzerinden yükler. Denetim yalnız eklentinin kayıtlı tam adına bağlanır. Builder kayıt defterinde özellik şeması varsa düzenleme ayrıştırılır. Modül yükleme ve React çizim hataları yalnız ilgili öğe denetimini etkiler.

## Sonuçlar

Yerleşik PDF düzenleyicisi ve yayımlanmış öğeler açılabilir. Etkin öğeler paletten eklenir ve şablonun normal sürüm akışında saklanır.
